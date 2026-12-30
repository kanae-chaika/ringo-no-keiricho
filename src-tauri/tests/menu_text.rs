// メニューバーの、Tauri の既定の英語の文字を、日本語の文字にする。
use ringo_no_keiricho_lib::menu_text::japanese_text_of;

#[test]
fn default_texts_become_japanese() {
    assert_eq!(japanese_text_of("Toggle Full Screen").as_deref(), Some("フルスクリーンの切り替え"));
    assert_eq!(japanese_text_of("Edit").as_deref(), Some("編集"));
}

#[test]
fn mnemonic_marks_are_ignored() {
    assert_eq!(japanese_text_of("&Copy").as_deref(), Some("コピー"));
    assert_eq!(japanese_text_of("Cu&t").as_deref(), Some("カット"));
    assert_eq!(japanese_text_of("C&lose Window").as_deref(), Some("ウインドウを閉じる"));
}

#[test]
fn app_name_is_kept() {
    assert_eq!(japanese_text_of("About 林檎の経理帳").as_deref(), Some("林檎の経理帳について"));
    assert_eq!(japanese_text_of("Hide 林檎の経理帳").as_deref(), Some("林檎の経理帳を隠す"));
    assert_eq!(japanese_text_of("Hide Others").as_deref(), Some("ほかを隠す"));
}

#[test]
fn other_texts_are_left() {
    assert_eq!(japanese_text_of("表示"), None);
    assert_eq!(japanese_text_of("林檎の経理帳"), None);
    assert_eq!(japanese_text_of(""), None);
}
