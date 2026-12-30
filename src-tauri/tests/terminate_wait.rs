// 終了の要求への返事を待つ状態。返事になるのは、待っている要求の番号への返事か時間切れだけで、要求ごとに1回だけ。
use ringo_no_keiricho_lib::terminate_wait::{Begin, TerminateWait};

// 新しい要求として待ち始め、その番号を返す。
fn begin_new(wait: &mut TerminateWait) -> u64 {
    match wait.begin() {
        Begin::Started(id) => id,
        Begin::AlreadyWaiting(id) => panic!("既に番号 {id} の要求を待っている"),
    }
}

#[test]
fn reply_to_waiting_request_is_the_answer_only_once() {
    let mut wait = TerminateWait::new();
    let id = begin_new(&mut wait);

    assert_eq!(wait.reply(id, true), Some(true));

    // 返事のあとに届く時間切れと、2回目の返事は、答えにならない
    assert_eq!(wait.time_out(id), None);
    assert_eq!(wait.reply(id, true), None);
}

#[test]
fn reply_carries_the_refusal() {
    let mut wait = TerminateWait::new();
    let id = begin_new(&mut wait);

    assert_eq!(wait.reply(id, false), Some(false));
}

#[test]
fn time_out_of_waiting_request_allows_terminate_only_once() {
    let mut wait = TerminateWait::new();
    let id = begin_new(&mut wait);

    assert_eq!(wait.time_out(id), Some(true));

    // 時間切れのあとに届く返事と、2回目の時間切れは、答えにならない
    assert_eq!(wait.reply(id, false), None);
    assert_eq!(wait.time_out(id), None);
}

#[test]
fn late_reply_and_time_out_of_previous_request_do_not_answer_the_next() {
    let mut wait = TerminateWait::new();
    let first = begin_new(&mut wait);
    assert_eq!(wait.time_out(first), Some(true));
    let second = begin_new(&mut wait);
    assert_ne!(second, first);

    assert_eq!(wait.reply(first, true), None);
    assert_eq!(wait.time_out(first), None);

    // 次の要求は、まだ待っている
    assert_eq!(wait.reply(second, false), Some(false));
}

#[test]
fn begin_while_waiting_does_not_start_a_new_request() {
    let mut wait = TerminateWait::new();
    let id = begin_new(&mut wait);

    match wait.begin() {
        Begin::AlreadyWaiting(waiting) => assert_eq!(waiting, id),
        Begin::Started(started) => panic!("待っている間に、新しい番号 {started} の要求を作った"),
    }

    // 待っているのは、はじめの要求のまま
    assert_eq!(wait.reply(id, true), Some(true));
}

#[test]
fn reply_without_waiting_request_is_not_an_answer() {
    let mut wait = TerminateWait::new();

    assert_eq!(wait.reply(1, true), None);
    assert_eq!(wait.time_out(1), None);
}
