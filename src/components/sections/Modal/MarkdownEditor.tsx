import MDEditor from '@uiw/react-md-editor'
import type { Element, Root } from 'hast'
import { createContext, useContext, useId, useState } from 'react'
import type { ComponentProps } from 'react'
import Markdown from 'react-markdown'
import type { ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Task } from '../../../util/types'
import {
    DESCRIPTION_COLUMN,
    LAST_CHANGED_COLUMN,
} from '../../../util/properties'
import useWindowDimensions from '../../../util/util'
import Button from '../../buttons/Button'
import ToastMessage from '../../util/ToastMessage'
import { db } from '../../../util/db'
import styles from './MarkdownEditor.module.scss'

interface MarkdownEditorProps {
    modalItem: Task
}

const CheckboxContext = createContext<{
    saving: boolean
    toggleCheckbox: (start: number, end: number, checked: boolean) => void
} | null>(null)

function DescriptionCheckbox({
    node,
    ...props
}: ComponentProps<'input'> & ExtraProps) {
    const context = useContext(CheckboxContext)
    const start = node?.properties.dataMarkerStart
    const end = node?.properties.dataMarkerEnd
    if (!context || typeof start !== 'number' || typeof end !== 'number') {
        return <input {...props} />
    }
    return (
        <input
            type="checkbox"
            aria-labelledby={props['aria-labelledby']}
            aria-disabled={context.saving || undefined}
            checked={props.checked}
            onChange={(event) =>
                context.toggleCheckbox(start, end, event.target.checked)
            }
        />
    )
}

function linkTaskCheckboxes(description: string, idPrefix: string) {
    return () => (tree: Root) => {
        function visit(node: Root | Element) {
            if (node.type === 'element' && node.tagName === 'li') {
                const children = node.children
                const paragraph = children.find(
                    (child): child is Element =>
                        child.type === 'element' && child.tagName === 'p'
                )
                const checkbox = (paragraph?.children ?? children).find(
                    (child): child is Element =>
                        child.type === 'element' &&
                        child.tagName === 'input' &&
                        child.properties.type === 'checkbox'
                )
                const offset = node.position?.start.offset
                if (checkbox && offset !== undefined) {
                    // GFM has already confirmed that this item starts with a task marker.
                    const start = description.indexOf('[', offset)
                    const end = description.indexOf(']', start + 1)
                    node.properties.id = `${idPrefix}-${start}`
                    checkbox.properties.ariaLabelledBy = node.properties.id
                    checkbox.properties.dataMarkerStart = start
                    checkbox.properties.dataMarkerEnd = end
                }
            }

            for (const child of node.children) {
                if (child.type === 'element') visit(child)
            }
        }

        visit(tree)
    }
}

const MarkdownEditor = ({ modalItem }: MarkdownEditorProps) => {
    const description = modalItem.description ?? ''
    const [value, setValue] = useState('')
    const [editingDescription, setEditingDescription] = useState<string | null>(
        null
    )
    const [saving, setSaving] = useState(false)
    const checkboxId = useId()
    const { height } = useWindowDimensions()
    const draftKey = `${modalItem.name}-desc-${modalItem.id}`
    const draftBaseKey = `${draftKey}-base`

    const saveDescription = async (next: string, expected: string) => {
        setSaving(true)
        try {
            const updated = await db.transaction('rw', db.tasks, async () => {
                const id = Number(modalItem.id)
                const task = await db.tasks.get(id)
                if (!task || (task.description ?? '') !== expected) return 0
                return db.tasks.update(id, {
                    [DESCRIPTION_COLUMN]: next,
                    [LAST_CHANGED_COLUMN]: new Date().toISOString(),
                })
            })
            if (!updated) {
                ToastMessage('The description changed before it could be saved')
                return false
            }
            return true
        } catch {
            ToastMessage('Failed to update description')
            return false
        } finally {
            setSaving(false)
        }
    }

    const onEditorOpen = () => {
        const draft = sessionStorage.getItem(draftKey)
        const draftBase = sessionStorage.getItem(draftBaseKey)
        setValue(
            draftBase === null || draftBase === description
                ? draft ?? description
                : description
        )
        setEditingDescription(description)
    }

    const onConfirm = async () => {
        if (
            editingDescription !== null &&
            (await saveDescription(value, editingDescription))
        ) {
            sessionStorage.removeItem(draftKey)
            sessionStorage.removeItem(draftBaseKey)
            setEditingDescription(null)
        }
    }

    const toggleCheckbox = (start: number, end: number, checked: boolean) => {
        if (saving) return
        // Associate an older cached draft with the description it was based on.
        if (
            sessionStorage.getItem(draftKey) !== null &&
            sessionStorage.getItem(draftBaseKey) === null
        ) {
            sessionStorage.setItem(draftBaseKey, description)
        }
        const next =
            description.slice(0, start + 1) +
            (checked ? 'x' : ' ') +
            description.slice(end)
        void saveDescription(next, description)
    }

    return (
        <div>
            <div>
                <div className={styles.editorHeader}>
                    <div className={styles.editorTitle}>Description</div>
                    {editingDescription === null && (
                        <div className={styles.editBtnWrap}>
                            <Button
                                label="Edit"
                                onClick={onEditorOpen}
                                disabled={saving}
                            />
                        </div>
                    )}
                </div>
                {editingDescription !== null ? (
                    <MDEditor
                        height={`${(height * 2) / 3}px`}
                        value={value}
                        onChange={(newValue) => {
                            setValue(newValue ?? '')
                            sessionStorage.setItem(draftKey, newValue ?? '')
                            sessionStorage.setItem(
                                draftBaseKey,
                                editingDescription
                            )
                        }}
                    />
                ) : (
                    description.trim() !== '' && (
                        <div className={styles.previewWrap}>
                            <CheckboxContext.Provider
                                value={{ saving, toggleCheckbox }}
                            >
                                <Markdown
                                    className={styles.markdown}
                                    remarkPlugins={[remarkGfm]}
                                    rehypePlugins={[
                                        linkTaskCheckboxes(
                                            description,
                                            checkboxId
                                        ),
                                    ]}
                                    components={{ input: DescriptionCheckbox }}
                                >
                                    {description}
                                </Markdown>
                            </CheckboxContext.Provider>
                        </div>
                    )
                )}
            </div>
            {editingDescription !== null && (
                <div className={styles.actionRow}>
                    <Button
                        label="Cancel"
                        onClick={() => setEditingDescription(null)}
                        disabled={saving}
                    />
                    <Button
                        label="Save"
                        onClick={onConfirm}
                        disabled={saving}
                    />
                </div>
            )}
        </div>
    )
}

export default MarkdownEditor
