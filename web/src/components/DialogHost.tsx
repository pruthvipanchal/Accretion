import { useEffect, useRef } from 'react'
import { settleDialog, useDialog } from '../lib/dialog'

/** Renders confirmDialog() requests in a native modal <dialog>. */
export function DialogHost() {
  const pending = useDialog()
  const ref = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (pending && !el.open) {
      el.showModal()
      // Destructive choices start on Cancel, so Enter can't confirm by accident.
      ;(pending.danger ? cancelRef : confirmRef).current?.focus()
    } else if (!pending && el.open) {
      el.close()
    }
  }, [pending])

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      aria-describedby={pending?.body ? 'dialog-body' : undefined}
      onCancel={(e) => {
        e.preventDefault()
        settleDialog(false)
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) settleDialog(false) // backdrop
      }}
    >
      {pending ? (
        <div className="dialog__panel">
          <h2 id="dialog-title">{pending.title}</h2>
          {pending.body ? <p id="dialog-body">{pending.body}</p> : null}
          <div className="dialog__actions">
            <button ref={cancelRef} className="btn" onClick={() => settleDialog(false)}>
              {pending.cancelLabel ?? 'Cancel'}
            </button>
            <button ref={confirmRef} className={pending.danger ? 'btn btn--danger-solid' : 'btn btn--primary'} onClick={() => settleDialog(true)}>
              {pending.confirmLabel}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  )
}
