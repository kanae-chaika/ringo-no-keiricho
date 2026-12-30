// 保存の窓で選んだ PDF のファイルへの書き込み。書く先の決まりは CSV と同じ（export_file.rs）。
// PDF の中身は WebView の印刷（print_page.rs）が一時ファイルへ直に書き、書けたら選ばれた名前へ差し替える。
use std::path::Path;

use crate::export_file::write_export;
use crate::storage::replace_with_new_temp;

pub const PDF_EXTENSION: &str = "pdf";
// 一時ファイルの名前の後ろ。同じ名前のものが既にあれば、消さずに別の名前（`-2` など）で作る
const PDF_TMP_SUFFIX: &str = "tmp-ringo-no-keiricho";

// 書く場所は一時ファイル、失敗の理由に出す場所は保存先。
pub fn write_pdf(chosen: &Path, write_pdf_file: impl FnOnce(&Path, &Path) -> Result<(), String>) -> Result<(), String> {
    write_export(chosen, PDF_EXTENSION, |target| {
        replace_with_new_temp(target, PDF_TMP_SUFFIX, |temp| write_pdf_file(temp, target))
    })
}
