# 配布版の出し方

Mac 用の `.dmg` は、GitHub Actions（`.github/workflows/release.yml`）が作る。版のタグを push すると、Releases の下書きに載る。公開は人がおこなう。

## 版を出す

1. 版を上げる。次の3つを同じ番号にする。`src-tauri/Cargo.lock` は、`cargo check` で合わせる。
   - `src-tauri/tauri.conf.json` の `version`
   - `package.json` の `version`
   - `src-tauri/Cargo.toml` の `version`
2. PR を `main` にマージする。
3. `main` のコミットに、版のタグ（`v0.1.0` の形）を付けて push する。番号が `tauri.conf.json` と違うと、Actions は失敗する。
4. Actions が終わったら、GitHub の Releases で下書きを開き、次の4つが載っているかを見て、`.dmg` を落として試す。
   - `ringo-no-keiricho.dmg`
   - `ringo-no-keiricho.app.tar.gz`、`ringo-no-keiricho.app.tar.gz.sig`、`latest.json`（アプリの更新用。消さない）
5. 説明の文を直し、「Publish release」を押す。「Set as a pre-release」は付けない（付けると、最新版のリンクの対象にならず、アプリの更新でも知らせられない）。公開すると、使っている人のアプリが、次に起動したときに知らせを出す。

タグを付けずに `.dmg` だけを試すときは、Actions の「Release」→「Run workflow」で動かし、実行の結果の画面から落とす。

## 最新版のリンク

ファイルの名前に版を入れないので、次のリンクは、版を上げても変わらない。

```text
https://github.com/kanae-chaika/ringo-no-keiricho/releases/latest/download/ringo-no-keiricho.dmg
```

アプリの更新も、同じ形のリンク（`releases/latest/download/latest.json`）を読む。

## 更新用の鍵

アプリの更新は、作者の鍵の署名が付いたファイルだけを受け付ける。Apple の鍵とは別のもので、お金はかからない。最初の版を公開する前に、1回だけ用意する。

⚠️ 秘密鍵かパスワードを無くすと、すでに使っている人に、アプリの更新を届けられなくなる（手で `.dmg` を入れ直してもらうしかない）。秘密鍵を他人に渡すと、偽の更新を配られるおそれがある。

1. 鍵を作る。聞かれたパスワードを決めて、2回入れる。

   ```bash
   corepack yarn tauri signer generate -w ~/.tauri/ringo-no-keiricho.key
   ```

2. `~/.tauri/ringo-no-keiricho.key`（秘密鍵）とパスワードの控えを、パスワード管理アプリなど、この Mac の外にも残る場所に取る。
3. リポジトリの「Settings」→「Secrets and variables」→「Actions」→「New repository secret」で、次の2つを登録する。

   | 名前 | 入れるもの |
   |---|---|
   | `TAURI_SIGNING_PRIVATE_KEY` | 秘密鍵のファイルの中身（下のコマンドで、クリップボードに入る） |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 1で決めたパスワード |

   ```bash
   pbcopy < ~/.tauri/ringo-no-keiricho.key
   ```

4. `~/.tauri/ringo-no-keiricho.key.pub`（公開鍵）の中身を、`src-tauri/tauri.conf.json` の `plugins.updater.pubkey` に入れて、PR を `main` にマージする。公開鍵は、人に見えてよい。

| 鍵の状態 | 版のタグを push したとき | Actions の画面から手で動かしたとき |
|---|---|---|
| 秘密鍵の登録か `pubkey` が無い | 失敗する | 警告を出し、`.dmg` だけを作る |
| 秘密鍵と `pubkey` の組が違う | 失敗する | 失敗する |
| そろっている | `.dmg` と更新用のファイルを下書きに載せる | `.dmg` と更新用のファイルを作る |

- 公開したあとは、鍵を作り直さない。`pubkey` を変えた版は、前の版を使っている人のアプリが、更新として受け付けない。
- 秘密鍵は、リポジトリに入れない。

## 紹介ページ

`site/` を、GitHub Actions（`.github/workflows/pages.yml`）が GitHub Pages に公開する。`main` で `site/` を変えると、公開し直す。

```text
https://kanae-chaika.github.io/ringo-no-keiricho/
```

- 初めて公開する前に、リポジトリの「Settings」→「Pages」→「Build and deployment」の「Source」で「GitHub Actions」を選ぶ。選ぶまでは、公開の Actions は失敗する。
- 先に Releases で1つ目の版を公開する。版が無いと、ダウンロードのボタンが「見つからない」のページになる。
- 選んだあとは、Actions の「Pages」→「Run workflow」で公開する。

## 署名

| Apple の鍵（secrets） | できるもの | 使う人の手間 |
|---|---|---|
| 1つも無い | 仮の署名（ad-hoc）だけの `.dmg` | 初めて開くとき、「システム設定」で許可する |
| 5つともある | Apple の署名と公証の付いた `.dmg` | 「システム設定」での許可は要らない |
| 足りないものがある | 作らずに失敗する | - |

仮の署名（`tauri.conf.json` の `signingIdentity` の `-`）は消さない。消すとアプリの署名が壊れた扱いになり、`codesign --verify` に通らない。

いまは Apple の署名と公証を使わない（年99ドルかかるため）。仮の署名だけで配る。

## Apple の署名と公証を使うことにしたときの準備

### 1. Apple Developer Program に入る（年99ドル）

1. [加入のページ](https://developer.apple.com/jp/programs/enroll/)から、個人として申し込む。Apple Account の2ファクタ認証が要る。
2. 名前は本名で入れる。

### 2. 証明書を作る

1. 「キーチェーンアクセス」を開き、メニューの「キーチェーンアクセス」→「証明書アシスタント」→「認証局に証明書を要求…」を選ぶ。
2. 「ユーザのメールアドレス」と「通称」を入れ、「CAのメールアドレス」は空にする。「ディスクに保存」を選んで進む。
3. [Certificates のページ](https://developer.apple.com/account/resources/certificates/list)で「+」を押す。
4. 「Developer ID」の「Developer ID Application」を選び、「Continue」を押す。
5. 「Choose File」で2のファイルを選び、「Continue」→「Download」を押す。
6. 落ちてきた `.cer` をダブルクリックする。
7. 「キーチェーンアクセス」の「自分の証明書」で、「Developer ID Application: …」を右クリックし、「書き出す…」を選ぶ。形式は `.p12` にし、パスワードを決める。

### 3. 公証に使うパスワードを作る

1. [Apple Account のページ](https://account.apple.com/)にサインインする。
2. 「サインインとセキュリティ」→「アプリ用パスワード」→「アプリ用パスワードを作成」を押す。

### 4. GitHub に登録する

リポジトリの「Settings」→「Secrets and variables」→「Actions」→「New repository secret」で、次の5つを登録する。

| 名前 | 入れるもの |
|---|---|
| `APPLE_CERTIFICATE` | `.p12` を文字に直したもの（下のコマンドで、クリップボードに入る） |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` を書き出すときに決めたパスワード |
| `APPLE_ID` | Apple Account のメールアドレス |
| `APPLE_PASSWORD` | 3で作ったアプリ用パスワード |
| `APPLE_TEAM_ID` | [Apple Developer のアカウント](https://developer.apple.com/account)に出る Team ID |

```bash
openssl base64 -A -in ~/Desktop/証明書.p12 | pbcopy
```

- `.p12` とパスワードは、リポジトリに入れない。登録が済んだら、`.p12` は安全な場所に控えを取り、デスクトップからは消す。
- Apple Account のパスワードを変えると、アプリ用パスワードは使えなくなる。作り直して、`APPLE_PASSWORD` を登録し直す。
