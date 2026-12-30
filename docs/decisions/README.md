# 決定・却下した案

項目ごとに1ファイル。「なぜそうしたか」「やらないと決めたこと」を書く。画面や計算の決まりそのものは、[要件定義](../requirements/要件定義.md) に書く。

| ファイル | 項目 | 主なコード |
|---|---|---|
| [assets.md](./assets.md) | 資産管理台帳、減価償却 | `core/closing/depreciation.ts`、`core/closing/assetEdit.ts`、`src/pages/AssetsPage.vue` |

- 「決定」「却下済み」の表だけを書く。
- 「前提」には、決定を支えるコードの場所か、見直す条件を書く。
- 決定が変わったら、行を書き換える。
