// メニューバーの「表示」の項目から、画面へ送るイベントの中身を決める。
// 中身の文字は、画面の受け口（src/storage/tauriStorage.ts の onZoomRequested）が受ける "in"・"out"・"reset" と同じ。
use ringo_no_keiricho_lib::zoom_menu::{
    ZOOM_IN_MENU_ID, ZOOM_OUT_MENU_ID, ZOOM_REQUESTED_EVENT, ZOOM_RESET_MENU_ID, zoom_action_of,
};

#[test]
fn zoom_items_map_to_screen_actions() {
    assert_eq!(zoom_action_of(ZOOM_IN_MENU_ID), Some("in"));
    assert_eq!(zoom_action_of(ZOOM_OUT_MENU_ID), Some("out"));
    assert_eq!(zoom_action_of(ZOOM_RESET_MENU_ID), Some("reset"));
}

#[test]
fn zoom_item_ids_are_distinct() {
    assert_ne!(ZOOM_IN_MENU_ID, ZOOM_OUT_MENU_ID);
    assert_ne!(ZOOM_IN_MENU_ID, ZOOM_RESET_MENU_ID);
    assert_ne!(ZOOM_OUT_MENU_ID, ZOOM_RESET_MENU_ID);
}

#[test]
fn other_items_are_not_zoom_actions() {
    // 「終了」（src/quit_menu.rs）や、既定のメニューの項目は、表示の大きさを変えない
    assert_eq!(zoom_action_of("quit"), None);
    assert_eq!(zoom_action_of(""), None);
}

#[test]
fn event_name_matches_screen() {
    assert_eq!(ZOOM_REQUESTED_EVENT, "zoom-requested");
}
