"""Player team tags follow the current roster, then the games, then Sleeper."""
from datetime import datetime
from zoneinfo import ZoneInfo

import pandas as pd

from build_data import kickoff_utc, latest_stamp_before, reconcile_team


def sched():
    return {
        1: [{'home': 'KC', 'away': 'DEN'}, {'home': 'SEA', 'away': 'NE'}],
        2: [{'home': 'KC', 'away': 'IND'}, {'home': 'ARI', 'away': 'SEA'}],
        7: [{'home': 'SEA', 'away': 'KC'}],
    }


def log(opps):
    return [{'wk': wk, 'opp': opp} for wk, opp in opps]


def test_games_keep_walker_on_kansas_city_when_sleeper_agrees():
    played = log([(1, 'DEN'), (2, 'IND'), (7, 'SEA')])
    assert reconcile_team('KC', 'KC', played, sched()) == 'KC'


def test_games_beat_a_stale_sleeper_team():
    played = log([(1, 'DEN'), (2, 'IND'), (7, 'SEA')])
    assert reconcile_team('KC', 'SEA', played, sched()) == 'KC'
    slate = {1: [{'home': 'HOU', 'away': 'BUF'}], 2: [{'home': 'HOU', 'away': 'CIN'}]}
    assert reconcile_team('HOU', 'MIA', log([(1, 'BUF'), (2, 'CIN')]), slate) == 'HOU'


def test_a_wrong_tag_follows_the_games():
    played = log([(1, 'NE'), (2, 'ARI')])
    assert reconcile_team('KC', 'KC', played, sched()) == 'SEA'


def test_sleeper_fills_a_team_only_when_he_has_not_played():
    assert reconcile_team('FA', 'SEA', [], sched()) == 'SEA'
    assert reconcile_team('SEA', '', [], sched()) == 'SEA'
    # One week is not enough to prove a team, so Sleeper wins. LAR is the Rams' LA.
    assert reconcile_team('SEA', 'LAR', [{'wk': 1, 'opp': 'NE'}], sched()) == 'LA'


def brissett_slate():
    # Eight Arizona games, then three Baltimore games. Arizona's week 14 is a bye.
    slate = {}
    ari = [(1, 'LAC'), (2, 'SEA'), (3, 'SF'), (4, 'NYG'), (5, 'DET'), (6, 'LA'), (7, 'DEN'), (8, 'DAL')]
    bal = [(10, 'LAC'), (11, 'CAR'), (12, 'HOU')]
    for wk, opp in ari:
        slate[wk] = [{'home': 'ARI', 'away': opp}]
    for wk, opp in bal:
        slate[wk] = [{'home': 'BAL', 'away': opp}]
    slate[14] = [{'home': 'BAL', 'away': 'TB'}]
    return slate, [{'wk': wk, 'opp': opp} for wk, opp in ari + bal]


def test_two_recent_games_leave_the_old_team_even_when_that_team_is_on_bye():
    slate, played = brissett_slate()
    # Sleeper still saying Arizona must not keep the bye. The last games are Baltimore.
    assert reconcile_team('ARI', 'ARI', played, slate, as_of_week=13) == 'BAL'
    assert reconcile_team('ARI', 'BAL', played, slate, 'BAL', 13) == 'BAL'


def test_a_roster_move_after_the_last_game_beats_the_old_club():
    # Every game was Denver. He has not played since week 11. Chart and Sleeper say Jacksonville.
    played = log([(7, 'ARI'), (8, 'KC'), (9, 'CAR'), (11, 'LV')])
    slate = {
        7: [{'home': 'DEN', 'away': 'ARI'}],
        8: [{'home': 'DEN', 'away': 'KC'}],
        9: [{'home': 'DEN', 'away': 'CAR'}],
        11: [{'home': 'DEN', 'away': 'LV'}],
    }
    assert reconcile_team('DEN', 'JAX', played, slate, 'JAX', 13) == 'JAX'
    # He played for Denver in the last completed week, so a disagreeing roster loses.
    played[-1] = {'wk': 13, 'opp': 'LV'}
    slate[13] = [{'home': 'DEN', 'away': 'LV'}]
    assert reconcile_team('DEN', 'JAX', played, slate, 'JAX', 13) == 'DEN'


def test_sunday_morning_depth_chart_is_the_one_used_for_that_game(tmp_path):
    from build_data import build_roles
    path = tmp_path / 'depth.csv'
    path.write_text('\n'.join([
        'dt,team,player_name,gsis_id,pos_abb,pos_rank',
        '2026-12-12T12:00:00Z,BAL,Old Guy,old,QB,1',
        '2026-12-13T07:01:19Z,BAL,Jacoby Brissett,brissett,QB,1',
        '2026-12-14T02:00:00Z,GB,After,after,QB,1',
        '2026-12-12T12:00:00Z,GB,Saturday,saturday,QB,1',
    ]) + '\n')
    games = pd.DataFrame([
        {'week': 14, 'gameday': '2026-12-13', 'gametime': '13:00', 'home_team': 'BAL', 'away_team': 'TB'},
        {'week': 14, 'gameday': '2026-12-13', 'gametime': '20:20', 'home_team': 'GB', 'away_team': 'BUF'},
    ])
    roles = build_roles(games, None, str(path), 2026)
    assert roles['14']['chart']['BAL']['QB'] == ['brissett']
    assert roles['14']['chart']['GB']['QB'] == ['saturday']


def test_a_sunday_morning_chart_is_before_kickoff_and_a_postgame_chart_is_not():
    kick = kickoff_utc('2026-12-13', '13:00')
    morning = pd.Timestamp(datetime(2026, 12, 13, 7, 1, tzinfo=ZoneInfo('UTC')))
    after = pd.Timestamp(datetime(2026, 12, 14, 2, 0, tzinfo=ZoneInfo('UTC')))
    assert latest_stamp_before([morning, after], kick) == morning
    night = kickoff_utc('2026-12-13', '20:20')
    assert latest_stamp_before([morning], night) == morning
    assert latest_stamp_before([after], night) is None
