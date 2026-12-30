// 印刷の画面の紙の印刷と、PDF への保存（要件定義.md 5.9「印刷・PDF」）。どちらも WebView の印刷（NSPrintOperation）を使い、
// 同じ用紙の設定（A4・向き・余白なし）にする。余白とページの分け方は画面の側（紙の要素の大きさと印刷用の CSS）で決める。
// WKWebView の createPDF は、ページに分けず1枚の長い PDF になるので使わない。
// 印刷の操作はメインスレッドで、終わるまで待たない形（runOperationModalForWindow）で動かす（待つ形の runOperation は終わらない）。
// 終わったことはデリゲートで受け、呼び出し元のスレッドへ送る。
// 印刷では、先に印刷の窓（NSPrintPanel）だけをシートで出し、取りやめたか印刷を選んだかを、窓が閉じたときのデリゲートの returnCode で受ける。
// 印刷を選んだあとの操作は、PDF と同じく窓を出さずに動かすので、操作が最後まで動かなかったときは失敗だけになる。
use std::cell::OnceCell;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Sender};

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2::{MainThreadMarker, MainThreadOnly, Message, define_class, msg_send, sel};
use objc2_app_kit::{
    NSModalResponseCancel, NSModalResponseOK, NSPaperOrientation, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintPanel,
    NSPrintSaveJob, NSPrintingPaginationMode, NSWindow,
};
use objc2_foundation::{NSInteger, NSObject, NSObjectProtocol, NSSize, NSString, NSURL};
use objc2_web_kit::WKWebView;
use tauri::{Runtime, WebviewWindow};

// A4 の短い辺と長い辺（pt）
const A4_SHORT_SIDE: f64 = 595.28;
const A4_LONG_SIDE: f64 = 841.89;

// 印刷・保存の終わり方。最後まで動いた・印刷の窓で取りやめた・始めたあとに失敗した
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PrintOutcome {
    Done,
    Canceled,
    Failed,
}

type PrintResult = Result<PrintOutcome, String>;

// 印刷の窓で選んだこと
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PanelChoice {
    Print,
    Cancel,
}

// 印刷の窓が閉じたときの returnCode から、印刷を続けるか、取りやめかを決める。取りやめになるのは、窓で取りやめたときだけ
fn panel_choice(return_code: NSInteger) -> Result<PanelChoice, String> {
    if return_code == NSModalResponseOK {
        Ok(PanelChoice::Print)
    } else if return_code == NSModalResponseCancel {
        Ok(PanelChoice::Cancel)
    } else {
        Err(format!("印刷の窓の結果が分かりません: {return_code}"))
    }
}

// 印刷の窓を閉じるまで持ち続けるもの。窓が閉じたときに、デリゲートが1回だけ取り出して手放す
struct PendingPrint {
    panel: Retained<NSPrintPanel>,
    webview: Retained<WKWebView>,
    window: Retained<NSWindow>,
    info: Retained<NSPrintInfo>,
    sender: Sender<PrintResult>,
}

// 窓を出さずに動かした操作の、終わったときの通知の success から、終わり方を決める。
// 取りやめる所が無いので、最後まで動かなかったときは失敗
fn operation_outcome(success: bool) -> PrintOutcome {
    if success { PrintOutcome::Done } else { PrintOutcome::Failed }
}

#[derive(Clone, Copy)]
pub enum PaperOrientation {
    Portrait,
    Landscape,
}

impl PaperOrientation {
    // 画面から受け取る向き（src/storage/types.ts の PaperOrientation と同じ文字）
    pub fn parse(text: &str) -> Result<Self, String> {
        match text {
            "portrait" => Ok(Self::Portrait),
            "landscape" => Ok(Self::Landscape),
            _ => Err(format!("用紙の向きが分かりません: {text}")),
        }
    }
}

// 印刷の窓を出して印刷する。印刷したら true、窓で取りやめたら false。始めたあとに失敗したらエラー。
pub fn print<R: Runtime>(window: &WebviewWindow<R>, orientation: PaperOrientation) -> Result<bool, String> {
    match run(window, orientation, None)? {
        PrintOutcome::Done => Ok(true),
        PrintOutcome::Canceled => Ok(false),
        PrintOutcome::Failed => Err("印刷を終えられません".to_string()),
    }
}

// 窓を出さずに、destination の PDF のファイルへ書く。
pub fn save_pdf_file<R: Runtime>(window: &WebviewWindow<R>, orientation: PaperOrientation, temp: &Path, target: &Path) -> Result<(), String> {
    match run(window, orientation, Some(temp.to_path_buf()))? {
        PrintOutcome::Done => Ok(()),
        PrintOutcome::Canceled | PrintOutcome::Failed => Err(format!("PDF を書けません: {}", target.display())),
    }
}

fn run<R: Runtime>(window: &WebviewWindow<R>, orientation: PaperOrientation, destination: Option<PathBuf>) -> PrintResult {
    let (sender, receiver) = mpsc::channel::<PrintResult>();
    window
        .with_webview(move |webview| {
            let failed = sender.clone();
            // 安全である理由: with_webview の中（メインスレッド）で、Tauri が渡した WKWebView と NSWindow のポインタを、その間だけ使う
            let started = unsafe { start(webview.inner().cast(), webview.ns_window().cast(), orientation, destination.as_deref(), sender) };
            if let Err(error) = started {
                let _ = failed.send(Err(error));
            }
        })
        .map_err(|error| format!("印刷を始められません: {error}"))?;
    receiver.recv().map_err(|_| "印刷の結果を受け取れません".to_string())?
}

// 安全である条件: メインスレッドから呼び、webview と window は、生きている WKWebView と NSWindow を指すこと。
unsafe fn start(
    webview: *const WKWebView,
    window: *const NSWindow,
    orientation: PaperOrientation,
    destination: Option<&Path>,
    sender: Sender<PrintResult>,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("印刷をメインスレッドで始めていない")?;
    // 安全である理由: 呼び出し元が、生きている WKWebView と NSWindow を指すことを保証している
    let (webview, window) = unsafe { (webview.as_ref(), window.as_ref()) };
    let (Some(webview), Some(window)) = (webview, window) else {
        return Err("印刷する画面がありません".to_string());
    };
    let info = print_info(orientation, destination)?;
    match destination {
        Some(_) => run_operation(mtm, webview, window, &info, sender),
        None => show_print_panel(mtm, webview, window, info, sender),
    }
    Ok(())
}

// 印刷の窓をシートで出す。窓が閉じたら、デリゲートが、取りやめたら取りやめを送り、印刷を選んだら、窓で決めた設定（info）で操作を動かす。
fn show_print_panel(mtm: MainThreadMarker, webview: &WKWebView, window: &NSWindow, info: Retained<NSPrintInfo>, sender: Sender<PrintResult>) {
    let panel = NSPrintPanel::printPanel(mtm);
    let delegate = PrintDelegate::shared(mtm);
    let pending = PendingPrint { panel: panel.clone(), webview: webview.retain(), window: window.retain(), info: info.clone(), sender };
    let context = Box::into_raw(Box::new(pending)).cast::<c_void>();
    // 完了ハンドラーで受ける版は macOS 14.0 より前で使えないので、前から使えるデリゲートの版を使う
    // 安全である理由: delegate は printPanelDidEnd:returnCode:contextInfo: を持つ PrintDelegate で、アプリが終わるまで持ち続ける。
    // contextInfo は、そのメソッドが1回だけ Box に戻して手放す
    #[allow(deprecated)]
    unsafe {
        panel.beginSheetWithPrintInfo_modalForWindow_delegate_didEndSelector_contextInfo(
            &info,
            window,
            Some(delegate.as_ref()),
            Some(sel!(printPanelDidEnd:returnCode:contextInfo:)),
            context,
        );
    }
}

// 印刷の窓も進み具合の窓も出さずに、info の設定で操作を動かす。終わったら、デリゲートが sender へ終わり方を送る。
fn run_operation(mtm: MainThreadMarker, webview: &WKWebView, window: &NSWindow, info: &NSPrintInfo, sender: Sender<PrintResult>) {
    // 安全である理由: info は print_info で作った NSPrintInfo
    let operation = unsafe { webview.printOperationWithPrintInfo(info) };
    operation.setShowsPrintPanel(false);
    operation.setShowsProgressPanel(false);
    // 印刷する画面の大きさを、WebView の大きさにそろえる（0 のままだと白いページになることがある）
    if let Some(view) = operation.view() {
        view.setFrame(webview.frame());
    }
    let delegate = PrintDelegate::shared(mtm);
    let context = Box::into_raw(Box::new(sender)).cast::<c_void>();
    // 安全である理由: delegate は printOperationDidRun:success:contextInfo: を持つ PrintDelegate で、アプリが終わるまで持ち続ける。
    // contextInfo は、そのメソッドが1回だけ Box に戻して手放す
    unsafe {
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            window,
            Some(delegate.as_ref()),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            context,
        );
    }
}

fn print_info(orientation: PaperOrientation, destination: Option<&Path>) -> Result<Retained<NSPrintInfo>, String> {
    let info = NSPrintInfo::new();
    let size = match orientation {
        PaperOrientation::Portrait => NSSize::new(A4_SHORT_SIDE, A4_LONG_SIDE),
        PaperOrientation::Landscape => NSSize::new(A4_LONG_SIDE, A4_SHORT_SIDE),
    };
    info.setOrientation(match orientation {
        PaperOrientation::Portrait => NSPaperOrientation::Portrait,
        PaperOrientation::Landscape => NSPaperOrientation::Landscape,
    });
    info.setPaperSize(size);
    info.setTopMargin(0.0);
    info.setBottomMargin(0.0);
    info.setLeftMargin(0.0);
    info.setRightMargin(0.0);
    info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
    info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
    if let Some(destination) = destination {
        let path = destination.to_str().ok_or_else(|| format!("PDF の場所に使えない文字があります: {}", destination.display()))?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        // 安全である理由: NSPrintSaveJob・NSPrintJobSavingURL は AppKit の定数で、保存先の値は NSURL（AppKit の決まり）
        unsafe {
            info.setJobDisposition(NSPrintSaveJob);
            info.dictionary().insert(NSPrintJobSavingURL, url.as_ref() as &AnyObject);
        }
    }
    Ok(info)
}

define_class!(
    // 安全である理由: 親の NSObject に、サブクラスを作るときの決まりは無い。PrintDelegate は Drop を持たない
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "RingoNoKeirichoPrintDelegate"]
    struct PrintDelegate;

    impl PrintDelegate {
        // 安全である理由: AppKit が runOperationModalForWindow で渡した didRunSelector として、この型で呼ぶ
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: &NSPrintOperation, success: Bool, context: *mut c_void) {
            if context.is_null() {
                return;
            }
            // 安全である理由: context は run_operation で Box::into_raw した Sender で、このメソッドは1つの操作につき1回だけ呼ばれる
            let sender = unsafe { Box::from_raw(context.cast::<Sender<PrintResult>>()) };
            let _ = sender.send(Ok(operation_outcome(success.as_bool())));
        }

        // 安全である理由: AppKit が beginSheetWithPrintInfo で渡した didEndSelector として、この型で呼ぶ
        #[unsafe(method(printPanelDidEnd:returnCode:contextInfo:))]
        fn panel_did_end(&self, _panel: &NSPrintPanel, return_code: NSInteger, context: *mut c_void) {
            if context.is_null() {
                return;
            }
            // 安全である理由: context は show_print_panel で Box::into_raw した PendingPrint で、このメソッドは1つの窓につき1回だけ呼ばれる
            let pending = unsafe { Box::from_raw(context.cast::<PendingPrint>()) };
            let PendingPrint { panel: _panel, webview, window, info, sender } = *pending;
            match panel_choice(return_code) {
                Ok(PanelChoice::Print) => run_operation(self.mtm(), &webview, &window, &info, sender),
                Ok(PanelChoice::Cancel) => {
                    let _ = sender.send(Ok(PrintOutcome::Canceled));
                }
                Err(error) => {
                    let _ = sender.send(Err(error));
                }
            }
        }
    }

    unsafe impl NSObjectProtocol for PrintDelegate {}
);

thread_local! {
    // デリゲートは、印刷の操作より長く生きている必要があるので、メインスレッドで1つ作って持ち続ける
    static DELEGATE: OnceCell<Retained<PrintDelegate>> = const { OnceCell::new() };
}

impl PrintDelegate {
    fn shared(mtm: MainThreadMarker) -> Retained<Self> {
        DELEGATE.with(|cell| {
            cell.get_or_init(|| {
                let this = Self::alloc(mtm).set_ivars(());
                // 安全である理由: NSObject の init を呼ぶだけ
                unsafe { msg_send![super(this), init] }
            })
            .clone()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 印刷の窓で取りやめたときだけ取りやめにする() {
        assert_eq!(panel_choice(0), Ok(PanelChoice::Cancel));
    }

    #[test]
    fn 印刷の窓で印刷を選んだときは印刷を続ける() {
        assert_eq!(panel_choice(1), Ok(PanelChoice::Print));
    }

    #[test]
    fn 印刷の窓の結果が分からないときは取りやめにせずエラーにする() {
        assert_eq!(panel_choice(2), Err("印刷の窓の結果が分かりません: 2".to_string()));
    }

    #[test]
    fn 操作が最後まで動いたときは成功にする() {
        assert_eq!(operation_outcome(true), PrintOutcome::Done);
    }

    #[test]
    fn 操作が最後まで動かなかったときは取りやめでなく失敗にする() {
        assert_eq!(operation_outcome(false), PrintOutcome::Failed);
    }
}
