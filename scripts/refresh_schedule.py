#!/usr/bin/env python3
"""Decide whether a data refresh should rebuild, and when the next one starts.

GitHub drops most scheduled workflow runs, including ones that avoid the top
of the hour. The reliable cadence is a chain: each refresh that actually
publishes dispatches the next run with the workflow token. The crons in
refresh.yml only restart that chain after it has been quiet for a while.

No extra token is required. workflow_dispatch from GITHUB_TOKEN is one of the
events GitHub still turns into a new run.
"""
from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime, timezone

# About hourly. The job itself is a couple of minutes, so the next run is
# dispatched this long after the current one started.
QUIET_SECONDS = 55 * 60
# Sunday, Monday, Thursday, and Saturday kickoff windows. Cheap on a public
# repo: the rebuild is a few minutes and the minutes are free.
GAME_SECONDS = 20 * 60
# A failed build retries soon, instead of waiting out the hour.
RETRY_SECONDS = 15 * 60
# A cron run rebuilds only when the chain has already missed its slot.
RESTART_AFTER = 50 * 60
# Two dispatches in the same minute are one refresh.
DISPATCH_SKIP = 90


def _aware(now):
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def is_game_window(now):
    """True during a US kickoff block, in both EST and EDT.

    Sunday from 13:00 UTC through Monday 05:00 UTC, Monday night, Thursday
    night, and the Saturday window. The edges sit an hour or two outside the
    first and last kickoff so a daylight-saving shift still lands inside.
    """
    now = _aware(now)
    weekday = now.weekday()  # Monday is 0, Sunday is 6
    minutes = now.hour * 60 + now.minute
    if weekday == 6 and minutes >= 13 * 60:
        return True
    if weekday == 6 and minutes < 5 * 60:
        return True
    if weekday == 0 and minutes < 5 * 60:
        return True
    if weekday == 0 and minutes >= 23 * 60:
        return True
    if weekday == 1 and minutes < 5 * 60:
        return True
    if weekday == 3 and minutes >= 23 * 60:
        return True
    if weekday == 4 and minutes < 5 * 60:
        return True
    if weekday == 5 and minutes >= 16 * 60:
        return True
    return False


def interval_seconds(now):
    return GAME_SECONDS if is_game_window(now) else QUIET_SECONDS


def should_skip(event, age_seconds):
    """Skip the download when this run is not the one that should rebuild.

    Schedule runs are the spare starter. They rebuild only after the chain has
    been quiet for RESTART_AFTER. A dispatch rebuilds unless another one
    already published in the last minute and a half.
    """
    if age_seconds is None:
        return False
    age = int(age_seconds)
    if age < 0:
        return False
    # A push of this workflow always rebuilds. A merge would otherwise be
    # skipped while the chain's last file is still under 50 minutes old.
    if event == 'push':
        return False
    if event == 'schedule':
        return age < RESTART_AFTER
    return age < DISPATCH_SKIP


def should_chain(skipped):
    return not skipped


def wait_seconds(started, now_epoch, failed=False):
    """Seconds to sleep before dispatching the next run. Never negative."""
    now_epoch = int(now_epoch)
    if failed or started in (None, ''):
        return RETRY_SECONDS
    started = int(started)
    now = datetime.fromtimestamp(now_epoch, timezone.utc)
    interval = interval_seconds(now)
    remaining = started + interval - now_epoch
    if remaining < 0:
        return 0
    if remaining > interval:
        return interval
    return int(remaining)


def _parse_now(text):
    if not text:
        return datetime.now(timezone.utc)
    stamp = datetime.fromisoformat(text.replace('Z', '+00:00'))
    return _aware(stamp)


def _emit(pairs):
    lines = ''.join(f'{key}={value}\n' for key, value in pairs.items())
    path = os.environ.get('GITHUB_OUTPUT')
    if path:
        with open(path, 'a', encoding='utf-8') as handle:
            handle.write(lines)
    else:
        sys.stdout.write(lines)


def _gate(args):
    now = _parse_now(args.now)
    age = args.age_seconds
    if age is None and args.committed:
        committed = _parse_now(args.committed)
        age = int((now - committed).total_seconds())
    skipped = should_skip(args.event, age)
    started = args.started or str(int(now.timestamp()))
    _emit({
        'skip': 'true' if skipped else 'false',
        'chain': 'yes' if should_chain(skipped) else 'no',
        'started': started,
        'interval': str(interval_seconds(now)),
    })
    return 0


def _wait(args):
    now_epoch = args.now or int(datetime.now(timezone.utc).timestamp())
    failed = str(args.failed).strip().lower() in {'1', 'true', 'yes', 'failure'}
    seconds = wait_seconds(args.started, now_epoch, failed=failed)
    _emit({'seconds': str(seconds)})
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description='Schedule the next Matchup Lab data refresh.')
    sub = parser.add_subparsers(dest='cmd', required=True)

    gate = sub.add_parser('gate')
    gate.add_argument('--event', required=True)
    gate.add_argument('--age-seconds', type=int, default=None)
    gate.add_argument('--committed', default='')
    gate.add_argument('--now', default='')
    gate.add_argument('--started', default='')
    gate.set_defaults(func=_gate)

    wait = sub.add_parser('wait')
    wait.add_argument('--started', default='')
    wait.add_argument('--now', type=int, default=0)
    wait.add_argument('--failed', default='false')
    wait.set_defaults(func=_wait)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == '__main__':
    sys.exit(main())
