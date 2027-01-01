<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { NAME_MISSING_MESSAGE } from '../components/inputMessages'
import { isComposingKey, undoRedoKey } from '../components/keyboard'
import { usePaneKeydown } from '../components/paneKeys'
import { useTypingField } from '../components/typingField'
import { useAppContext } from '../stores/appContext'

const { store } = useAppContext()
const nameId = useId()
const reasonId = useId()
const name = ref(store.officeDisplayName.value)
const typing = useTypingField<'name'>(() => name.value.trim() === '' ? ['name'] : [])
const isReasonShown = computed(() => typing.isReasonShown('name'))

function resetDraft(): void {
  name.value = store.officeDisplayName.value
  typing.stopTyping()
  typing.resetSubmit()
}

function save(): void {
  typing.trySubmit()
  if (store.renameOffice(name.value)) resetDraft()
}

const onKeydown = usePaneKeydown((event) => {
  if (isComposingKey(event) || !store.canRenameOffice.value) return
  const action = undoRedoKey(event)
  if (action === null) return
  event.preventDefault()
  if (name.value !== store.officeDisplayName.value) {
    if (action === 'undo') resetDraft()
    return
  }
  if (action === 'undo') void store.undo()
  else void store.redo()
})

watch([store.officeDisplayName, store.openedCount], resetDraft)
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="page">
    <h1 class="page-title">事業所の名前</h1>
    <form class="name-form" @submit.prevent="save">
      <label :for="nameId">事業所の名前</label>
      <input
        :id="nameId"
        v-model="name"
        type="text"
        class="fi"
        :readonly="!store.canRenameOffice.value"
        :class="{ 'has-error': isReasonShown }"
        :aria-invalid="isReasonShown ? 'true' : undefined"
        :aria-describedby="isReasonShown ? reasonId : undefined"
        @input="typing.startTyping('name')"
        @blur="typing.leave"
      />
      <p v-if="isReasonShown" :id="reasonId" class="error-text" role="alert">{{ NAME_MISSING_MESSAGE }}</p>
      <div class="actions">
        <button type="submit" class="b primary" :disabled="!store.canRenameOffice.value">保存</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.name-form {
  display: grid;
  width: min(100%, 28rem);
}
.actions {
  justify-self: end;
}
</style>
