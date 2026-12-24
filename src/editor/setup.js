// Import necessary modules from codemirror
import { basicSetup } from 'codemirror'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'

/**
 * Get language extension based on the specified language.
 * @param {string} language - The language name.
 * @returns {Array} - The corresponding language extension.
 */
function getLangExt(language) {
  switch (language) {
    case 'javascript':
      return javascript({ jsx: true, typescript: true })
    case 'json':
      return json()
    case 'markdown':
      return markdown()
    case 'python':
      return python()
    case 'html':
      return html()
    case 'css':
      return css()
    default:
      return []
  }
}

/**
 * Create a new editor instance.
 * For large files, skip basicSetup and language parsing to avoid blocking the UI.
 * @param {HTMLElement} container - The container element for the editor.
 * @param {{ content: string, language: string, onChange: Function, large?: boolean, readOnly?: boolean }} options - Configuration options for the editor.
 * @returns {EditorView} - The created EditorView instance.
 */
export function createEditor(container, { content, language, onChange, large = false, readOnly = false }) {
  const baseExts = large
    ? [
        oneDark,
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly)
      ]
    : [basicSetup, oneDark, getLangExt(language)]
  const view = new EditorView({
    state: EditorState.create({
      doc: content,
      extensions: [
        ...baseExts,
        // Listener to call onChange when document changes
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChange && onChange(update.state.doc.toString())
          }
        })
      ]
    }),
    parent: container
  })
  return view
}
