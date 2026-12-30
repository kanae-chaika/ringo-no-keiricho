# `.dmg` の窓の背景

- `background.svg`: 元の絵。大きさは、`tauri.conf.json` の `windowSize` と同じ 660×520。
- `background.tiff`: `.dmg` に入れる絵。ふつうの画面用と、高精細の画面用（2倍）の2枚を、1つのファイルに入れたもの。

`background.svg` を直したら、1倍（660×520）と2倍（1320×1040）の PNG に書き出し、次で `background.tiff` を作り直す。

```bash
tiffutil -cathidpicheck background.png background@2x.png -out background.tiff
```
