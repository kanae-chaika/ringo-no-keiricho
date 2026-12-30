// macOS のメニューバーの文字を日本語にする。Tauri の既定のメニュー（Menu::default）の文字は英語なので、組み立てたあとに置き換える。
// 表に無い項目は、そのままにする（「表示」の表示の大きさの項目と「終了」は、zoom_menu.rs と quit_menu.rs が日本語で作る）。

// 既定のメニューの文字と、日本語の文字
const TEXTS: [(&str, &str); 16] = [
    ("Services", "サービス"),
    ("Hide Others", "ほかを隠す"),
    ("File", "ファイル"),
    ("Close Window", "ウインドウを閉じる"),
    ("Edit", "編集"),
    ("Undo", "取り消す"),
    ("Redo", "やり直す"),
    ("Cut", "カット"),
    ("Copy", "コピー"),
    ("Paste", "ペースト"),
    ("Select All", "すべてを選択"),
    ("Toggle Full Screen", "フルスクリーンの切り替え"),
    ("Window", "ウインドウ"),
    ("Minimize", "しまう"),
    ("Zoom", "拡大/縮小"),
    ("Help", "ヘルプ"),
];
// アプリの名前が後ろに付く項目の、英語の始めと日本語の終わり（「About ○○」→「○○について」）
const NAMED_TEXTS: [(&str, &str); 2] = [("About ", "について"), ("Hide ", "を隠す")];

// 既定のメニューの項目の文字から、日本語の文字を決める。表に無ければ None
pub fn japanese_text_of(text: &str) -> Option<String> {
    // 既定の文字には、Windows のキーの印の & が入っている（「&Copy」）
    let plain = text.replace('&', "");
    if let Some((_, japanese)) = TEXTS.iter().find(|(english, _)| *english == plain) {
        return Some((*japanese).to_string());
    }
    NAMED_TEXTS
        .iter()
        .find_map(|(prefix, suffix)| plain.strip_prefix(prefix).map(|name| format!("{name}{suffix}")))
}

#[cfg(target_os = "macos")]
pub use macos::translate;

#[cfg(target_os = "macos")]
mod macos {
    use super::japanese_text_of;
    use tauri::Wry;
    use tauri::menu::{Menu, MenuItemKind};

    // メニューの全部の項目の文字を、日本語にする
    pub fn translate(menu: &Menu<Wry>) -> tauri::Result<()> {
        translate_items(menu.items()?)
    }

    fn translate_items(items: Vec<MenuItemKind<Wry>>) -> tauri::Result<()> {
        for item in items {
            match item {
                MenuItemKind::Submenu(submenu) => {
                    if let Some(text) = japanese_text_of(&submenu.text()?) {
                        submenu.set_text(text)?;
                    }
                    translate_items(submenu.items()?)?;
                }
                MenuItemKind::Predefined(predefined) => {
                    if let Some(text) = japanese_text_of(&predefined.text()?) {
                        predefined.set_text(text)?;
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }
}
