'use client';

import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { TypedConfirmDialog } from '@/components/common/TypedConfirmDialog';
import { COPY } from './copy';
import styles from './DeleteNowDialogs.module.css';

/** How long the final button stays off, so the second click of a double click on "Continue" cannot press it. */
const ARM_DELAY_MS = 600;

interface DeleteNowDialogsProps {
  readonly open: boolean;
  /** Hosted deletes an account; self-host erases the install's data. */
  readonly hosted: boolean;
  readonly busy: boolean;
  /** Called only after both steps. */
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** "Delete now" in two steps: type the word, then confirm a screen that lists what goes (#783). */
export function DeleteNowDialogs({ open, hosted, busy, onConfirm, onCancel }: DeleteNowDialogsProps) {
  const [reviewing, setReviewing] = useState(false);
  const [armed, setArmed] = useState(false);
  const copy = hosted ? COPY.now : COPY.erase;

  useEffect(() => {
    if (!reviewing) return;
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setArmed(false);
    };
  }, [reviewing]);

  const cancel = () => {
    setReviewing(false);
    onCancel();
  };

  return (
    <>
      <TypedConfirmDialog open={open && !reviewing} title={copy.title} confirmLabel="Continue" busy={busy} onConfirm={() => setReviewing(true)} onCancel={cancel}>
        <p>{copy.body}</p>
      </TypedConfirmDialog>

      <ConfirmDialog
        open={open && reviewing}
        title="Are you sure?"
        message={copy.review}
        confirmLabel={copy.button}
        busy={busy}
        confirmDisabled={!armed}
        onConfirm={() => {
          setReviewing(false);
          onConfirm();
        }}
        onCancel={cancel}
      >
        <ul className={styles.list}>
          {copy.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </>
  );
}
