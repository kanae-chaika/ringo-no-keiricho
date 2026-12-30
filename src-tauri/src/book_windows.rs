use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::async_runtime::{Receiver, Sender, channel};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const CHANGED: &str = "book-places-changed";
type Registry = Mutex<BookWindows>;

#[derive(Default)]
pub struct BookWindows {
    next: u64,
    transfers: HashMap<String, (Option<String>, Sender<Result<(), String>>)>,
    requests: HashMap<String, String>,
    windows: HashMap<String, String>,
    ready: HashSet<String>,
    splits: HashMap<String, String>,
    exports: HashMap<String, usize>,
}

impl BookWindows {
    fn is_taken(&self, key: &str) -> bool {
        self.windows
            .values()
            .chain(self.splits.values())
            .any(|v| v == key)
    }

    pub fn can_set_split(&mut self, label: String, key: Option<String>) -> bool {
        if self.transfers.values().any(|(source, _)| source.as_ref() == Some(&label)) {
            return false;
        }
        if let Some(key) = key {
            if self.is_taken(&key) || self.splits.contains_key(&label) {
                return false;
            }
            self.splits.insert(label, key);
        } else {
            self.splits.remove(&label);
        }
        true
    }

    // 作成中も場所を押さえる。移すときだけ、自分の右側の予約を引き継ぐ。
    pub fn reserve(
        &mut self,
        from: &str,
        key: String,
        request: String,
        is_moving: bool,
    ) -> Option<(String, Receiver<Result<(), String>>)> {
        if is_moving {
            if self.splits.get(from) != Some(&key) || self.windows.values().any(|item| item == &key)
            {
                return None;
            }
        } else if self.is_taken(&key) {
            return None;
        }
        self.next += 1;
        let label = format!("book-{}", self.next);
        self.requests.insert(label.clone(), request);
        self.windows.insert(label.clone(), key);
        let (sender, receiver) = channel(1);
        self.transfers
            .insert(label.clone(), (is_moving.then(|| from.to_owned()), sender));
        Some((label, receiver))
    }

    pub fn take(&mut self, label: &str) -> Option<String> {
        self.requests.remove(label)
    }

    // 生成後に読込や同期が失敗しても、元の右側の予約はそのまま使える。
    pub fn complete(&mut self, label: &str, error: Option<String>) -> Result<(), String> {
        let Some((source, sender)) = self.transfers.remove(label) else {
            return Err("ウインドウを開く指定がありません".into());
        };
        let result = if let Some(reason) = error {
            Err(reason)
        } else if self.requests.contains_key(label) {
            Err("ウインドウの準備ができていません".into())
        } else if source
            .as_ref()
            .is_some_and(|from| self.splits.get(from) != self.windows.get(label))
        {
            Err("移動元の帳簿が変わりました".into())
        } else {
            Ok(())
        };
        if result.is_ok() {
            if let Some(source) = source {
                self.splits.remove(&source);
            }
            self.ready.insert(label.to_owned());
        } else {
            self.remove(label);
        }
        sender
            .try_send(result.clone())
            .map_err(|_| "元のウインドウに返事ができません".to_string())?;
        result
    }

    pub fn start_export(&mut self, label: &str) {
        if self.windows.contains_key(label) {
            *self.exports.entry(label.to_owned()).or_default() += 1;
        }
    }

    pub fn finish_export(&mut self, label: &str) {
        if let Some(count) = self.exports.get_mut(label) {
            *count -= 1;
            if *count == 0 {
                self.exports.remove(label);
            }
        }
    }

    pub fn has_exports(&self) -> bool {
        !self.exports.is_empty()
    }

    pub fn remove(&mut self, label: &str) {
        self.exports.remove(label);
        self.ready.remove(label);
        self.transfers.remove(label);
        self.requests.remove(label);
        self.windows.remove(label);
        self.splits.remove(label);
    }

    pub fn places(&self) -> Vec<(String, String, bool, bool)> {
        self.windows
            .iter()
            .map(|(l, k)| (l.clone(), k.clone(), true, self.ready.contains(l)))
            .chain(
                self.splits
                    .iter()
                    .map(|(l, k)| (l.clone(), k.clone(), false, true)),
            )
            .collect()
    }
}

#[cfg(target_os = "macos")]
pub struct WindowExport<'a> {
    registry: State<'a, Registry>,
    label: &'a str,
}

#[cfg(target_os = "macos")]
impl<'a> WindowExport<'a> {
    pub fn new(window: &'a WebviewWindow) -> Self {
        let registry = window.state::<Registry>();
        let label = window.label();
        registry.lock().unwrap().start_export(label);
        Self { registry, label }
    }
}

#[cfg(target_os = "macos")]
impl Drop for WindowExport<'_> {
    fn drop(&mut self) {
        self.registry.lock().unwrap().finish_export(self.label);
    }
}

fn notify(app: &AppHandle) {
    if let Err(error) = app.emit(CHANGED, ()) {
        eprintln!("ウインドウの一覧を通知できない: {error}");
    }
}

// Finderからの要求が予約を見て待機している場合、生成失敗でも一覧を再取得させる。
// 通知先がすぐ一覧を読めるよう、ロックは通知の前に解放する。
fn remove_and_notify(registry: &Registry, label: &str, changed: impl FnOnce()) {
    registry.lock().unwrap().remove(label);
    changed();
}

#[tauri::command]
pub async fn open_book_window(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Registry>,
    key: String,
    request: String,
    is_moving: bool,
) -> Result<bool, String> {
    let Some((label, mut completion)) =
        state
            .lock()
            .unwrap()
            .reserve(window.label(), key, request, is_moving)
    else {
        return Ok(false);
    };
    let result = WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .title("林檎の経理帳")
        .inner_size(1380., 884.)
        .min_inner_size(630., 500.)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .disable_drag_drop_handler()
        .build();
    if let Err(error) = result {
        remove_and_notify(&state, &label, || notify(&app));
        return Err(error.to_string());
    }
    notify(&app);
    completion
        .recv()
        .await
        .ok_or_else(|| "開く途中でウインドウが閉じられました".to_string())??;
    Ok(true)
}

#[tauri::command]
pub fn complete_book_transfer(
    app: AppHandle,
    window: WebviewWindow,
    state: State<Registry>,
    error: Option<String>,
) -> Result<(), String> {
    let result = state
        .lock()
        .unwrap()
        .complete(window.label(), error.clone());
    notify(&app);
    if error.is_some() {
        return Ok(());
    }
    result
}

#[tauri::command]
pub fn take_book_window_request(window: WebviewWindow, state: State<Registry>) -> Option<String> {
    state.lock().unwrap().take(window.label())
}

#[tauri::command]
pub fn set_book_window_places(
    app: AppHandle,
    window: WebviewWindow,
    state: State<Registry>,
    key: Option<String>,
) -> bool {
    let is_accepted = state
        .lock()
        .unwrap()
        .can_set_split(window.label().into(), key);
    if is_accepted {
        notify(&app);
    }
    is_accepted
}

#[tauri::command]
pub fn list_book_window_places(state: State<Registry>) -> Vec<(String, String, bool, bool)> {
    state.lock().unwrap().places()
}

#[tauri::command]
pub async fn close_book_windows(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("元のウインドウから閉じてください".into());
    }
    for (label, child) in app.webview_windows() {
        if label.starts_with("book-") {
            child.destroy().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn on_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if matches!(event, tauri::WindowEvent::Destroyed) {
        remove_and_notify(&window.state::<Registry>(), window.label(), || {
            notify(window.app_handle())
        });
    }
}

#[cfg(test)]
mod tests {
    use super::{Registry, remove_and_notify};

    #[test]
    fn failed_build_releases_only_the_child_before_notification() {
        for is_moving in [false, true] {
            let registry = Registry::default();
            let key = "2026.json".to_string();
            let mut books = registry.lock().unwrap();
            if is_moving {
                assert!(books.can_set_split("main".into(), Some(key.clone())));
            }
            let (label, mut completion) = books
                .reserve("main", key.clone(), "request".into(), is_moving)
                .unwrap();
            assert!(
                books
                    .places()
                    .iter()
                    .any(|entry| entry.0 == label && !entry.3)
            );
            drop(books);
            let mut observed = None;
            remove_and_notify(&registry, &label, || {
                observed = Some(registry.try_lock().unwrap().places());
            });
            let expected = if is_moving {
                vec![("main".to_string(), key.clone(), false, true)]
            } else {
                vec![]
            };
            assert_eq!(observed, Some(expected));
            assert!(completion.try_recv().is_err());
            let mut books = registry.lock().unwrap();
            assert!(books.take(&label).is_none());
            assert!(
                books
                    .reserve("main", key, "retry".into(), is_moving)
                    .is_some()
            );
        }
    }
}
