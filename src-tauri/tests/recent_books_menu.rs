// メニューバーの「ファイル」の「履歴をクリア」から、画面へ送るイベントの名前と、項目の ID。
// 名前は、画面の受け口（src/storage/tauriStorage.ts の onClearRecentBooksRequested）が待つものと同じ。
use ringo_no_keiricho_lib::recent_books_menu::{
    CLEAR_RECENT_BOOKS_MENU_ID, CLEAR_RECENT_BOOKS_REQUESTED_EVENT,
};
use ringo_no_keiricho_lib::zoom_menu::{
    ZOOM_IN_MENU_ID, ZOOM_OUT_MENU_ID, ZOOM_REQUESTED_EVENT, ZOOM_RESET_MENU_ID, zoom_action_of,
};

#[test]
fn event_name_matches_screen() {
    assert_eq!(CLEAR_RECENT_BOOKS_REQUESTED_EVENT, "clear-recent-books-requested");
}

#[test]
fn event_is_not_the_zoom_event() {
    assert_ne!(CLEAR_RECENT_BOOKS_REQUESTED_EVENT, ZOOM_REQUESTED_EVENT);
}

#[test]
fn item_id_is_not_shared_with_other_items() {
    // 「終了」（src/quit_menu.rs）と、表示の大きさの項目（src/zoom_menu.rs）の ID と重ならない
    assert_ne!(CLEAR_RECENT_BOOKS_MENU_ID, "quit");
    assert_ne!(CLEAR_RECENT_BOOKS_MENU_ID, ZOOM_IN_MENU_ID);
    assert_ne!(CLEAR_RECENT_BOOKS_MENU_ID, ZOOM_OUT_MENU_ID);
    assert_ne!(CLEAR_RECENT_BOOKS_MENU_ID, ZOOM_RESET_MENU_ID);
    assert_eq!(zoom_action_of(CLEAR_RECENT_BOOKS_MENU_ID), None);
}
