import { createApp } from 'vue'
import App from './App.vue'
import { createStorage } from './storage'
import { APP_CONTEXT_KEY } from './stores/appContext'
import { BOOK_WINDOW, createBookWindow } from './stores/bookWindow'
import './styles/colors.css'
import './styles/base.css'

// 保存先・store・セッションを作って画面に配り、起動する（最後に開いた事業所があれば開く）。
async function main(): Promise<void> {
  const storage = await createStorage()
  const now = () => new Date()
  const book = await createBookWindow(storage, now, Math.random)
  const { store, session } = book.left
  createApp(App).provide(BOOK_WINDOW, book).provide(APP_CONTEXT_KEY, { store, session }).mount('#app')
  if (book.isMain) await session.start()
}

void main()
