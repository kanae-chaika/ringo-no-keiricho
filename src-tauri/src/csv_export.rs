// 保存の窓で選んだ CSV のファイルへの書き込み。中身は文字列のまま扱い、CSV として解釈しない（BOM・改行も変えない）。
// 書く先の決まり（拡張子・年度のフォルダの中を断る・付けた名前の確保）は、PDF と同じ export_file.rs にある。
use std::path::Path;

use crate::export_file::write_export;
use crate::storage::save_atomic_new_temp;

pub const CSV_EXTENSION: &str = "csv";
// 一時ファイルの名前の後ろ。同じ名前のものが既にあれば、消さずに別の名前（`-2` など）で作る
const CSV_TMP_SUFFIX: &str = "tmp-ringo-no-keiricho";

pub fn write_csv(chosen: &Path, text: &str) -> Result<(), String> {
    write_export(chosen, CSV_EXTENSION, |target| save_atomic_new_temp(target, text, CSV_TMP_SUFFIX))
}
