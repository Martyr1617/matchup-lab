"""The refresh chain's cadence: game windows, skips, and the wait before the next run."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

import refresh_schedule as sched  # noqa: E402


def at(text):
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


def test_sunday_kickoff_window_is_a_game_day_and_tuesday_afternoon_is_not():
    assert sched.is_game_window(at('2026-11-29T18:00:00'))
    assert sched.is_game_window(at('2026-11-29T13:00:00'))
    assert sched.is_game_window(at('2026-11-30T03:00:00'))
    assert not sched.is_game_window(at('2026-11-29T12:00:00'))
    assert not sched.is_game_window(at('2026-12-01T16:00:00'))


def test_monday_thursday_and_saturday_windows():
    assert sched.is_game_window(at('2026-11-30T23:30:00'))
    assert sched.is_game_window(at('2026-12-01T02:00:00'))
    assert not sched.is_game_window(at('2026-12-01T15:00:00'))
    assert sched.is_game_window(at('2026-12-03T23:30:00'))
    assert sched.is_game_window(at('2026-12-04T02:00:00'))
    assert not sched.is_game_window(at('2026-12-04T15:00:00'))
    assert sched.is_game_window(at('2026-12-05T18:00:00'))
    assert sched.is_game_window(at('2026-12-06T04:00:00'))
    assert not sched.is_game_window(at('2026-12-05T12:00:00'))


def test_a_cron_does_not_rebuild_while_the_chain_is_keeping_up():
    assert sched.should_skip('schedule', 20 * 60)
    assert not sched.should_skip('push', 20 * 60)
    assert not sched.should_skip('schedule', 50 * 60)
    assert not sched.should_skip('push', 50 * 60)
    assert not sched.should_skip('schedule', None)
    assert sched.should_chain(True) is False
    assert sched.should_chain(False) is True


def test_a_dispatch_rebuilds_unless_one_just_finished():
    assert sched.should_skip('workflow_dispatch', 30)
    assert not sched.should_skip('workflow_dispatch', 18 * 60)
    assert not sched.should_skip('workflow_dispatch', 40 * 60)


def test_wait_hits_the_game_interval_and_the_quiet_interval():
    started = 1_000_000
    # Two minutes into a Sunday run: 18 minutes left of the 20.
    sunday = int(at('2026-11-29T18:02:00').timestamp())
    assert sched.wait_seconds(sunday - 120, sunday) == 18 * 60
    # Two minutes into a Tuesday run: 53 minutes left of the 55.
    tuesday = int(at('2026-12-01T16:02:00').timestamp())
    assert sched.wait_seconds(tuesday - 120, tuesday) == 53 * 60
    # The job ran longer than the slot. Dispatch immediately, do not sleep negative.
    assert sched.wait_seconds(started, started + 4000) == 0


def test_a_failure_retries_in_fifteen_minutes():
    now = int(at('2026-11-29T18:00:00').timestamp())
    assert sched.wait_seconds(now - 120, now, failed=True) == 15 * 60
    assert sched.wait_seconds('', now, failed=False) == 15 * 60


def test_gate_and_wait_write_action_outputs(tmp_path, monkeypatch):
    out = tmp_path / 'github_output'
    monkeypatch.setenv('GITHUB_OUTPUT', str(out))
    assert sched.main([
        'gate', '--event', 'schedule', '--age-seconds', '600',
        '--now', '2026-12-01T16:00:00+00:00', '--started', '1700000000',
    ]) == 0
    text = out.read_text()
    assert 'skip=true' in text
    assert 'chain=no' in text
    assert 'started=1700000000' in text

    out.write_text('')
    assert sched.main([
        'wait', '--started', '1000', '--now', '1120', '--failed', 'false',
    ]) == 0
    # 1000 is 1970, not a game window. Quiet interval is 55 minutes.
    assert 'seconds=3180' in out.read_text()


def test_workflow_chains_itself_and_keeps_odd_minute_crons():
    workflow = Path('.github/workflows/refresh.yml').read_text()
    assert "cron: '7 * * * *'" in workflow
    assert "cron: '23 * * * *'" in workflow
    assert "cron: '41 * * * *'" in workflow
    assert 'scripts/refresh_schedule.py' in workflow
    assert 'actions: write' in workflow
    assert 'workflows/refresh.yml/dispatches' in workflow
    assert 'schedule-next' in workflow
    # The sleep must not hold the refresh lock, or a restart cron cannot run.
    refresh_job = workflow.split('schedule-next:', 1)[0]
    assert 'group: refresh' in refresh_job
    assert 'group: refresh' not in workflow.split('schedule-next:', 1)[1]


def test_health_check_still_has_a_second_daily_chance_and_the_three_hour_gap():
    health = Path('.github/workflows/health.yml').read_text()
    assert "cron: '55 13 * * *" in health
    assert "cron: '17 21 * * *" in health
    source = Path('scripts/health_check.py').read_text()
    assert 'GAP = timedelta(hours=3)' in source
    assert 'hours=26' in source
