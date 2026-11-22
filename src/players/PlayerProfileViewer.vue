<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { compileForPreview } from '../bbcode/compatibility'
import { createReadOnlyEditorExtensions } from '../editor'
import { PreviewPane } from '../preview'

const props = defineProps<{ raw: string }>()

const sourceHost = ref<HTMLElement | null>(null)
let sourceView: EditorView | undefined

const previewResult = computed(() => compileForPreview(props.raw))

function createSourceState(doc: string) {
  return EditorState.create({
    doc,
    extensions: [lineNumbers(), ...createReadOnlyEditorExtensions()],
  })
}

onMounted(() => {
  if (!sourceHost.value) return
  sourceView = new EditorView({
    state: createSourceState(props.raw),
    parent: sourceHost.value,
  })
})

// 只读状态不接受修改文档的事务，换玩家时直接重建状态。
watch(
  () => props.raw,
  (raw) => {
    if (!sourceView) return
    sourceView.setState(createSourceState(raw))
  },
)

onBeforeUnmount(() => {
  sourceView?.destroy()
  sourceView = undefined
})
</script>

<template>
  <div class="player-profile-viewer">
    <section class="player-profile-pane player-profile-source-pane" aria-label="主页 BBCode 源码">
      <header class="player-profile-pane-head">
        <span class="player-profile-pane-title">源码</span>
        <span class="player-profile-pane-note">只读</span>
      </header>
      <div ref="sourceHost" class="player-profile-source"></div>
    </section>

    <section class="player-profile-pane player-profile-preview-pane" aria-label="主页预览">
      <header class="player-profile-pane-head">
        <span class="player-profile-pane-title">预览</span>
        <span class="player-profile-pane-note">只读</span>
      </header>
      <div class="player-profile-preview-scroll">
        <PreviewPane :result="previewResult" />
      </div>
    </section>
  </div>
</template>
