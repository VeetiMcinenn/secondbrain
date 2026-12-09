// Quick capture: one shortcut (C, or Ctrl+Shift+Space while typing), type, Enter.
import { useState } from 'react';
import { useI18n } from '../app/i18n.ts';
import { store } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { Modal } from './ui.tsx';

export function CaptureDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');

  const save = () => {
    const item = store.capture(text);
    if (item) toast(t('capture.saved'));
    onClose();
  };

  return (
    <Modal onClose={onClose} label={t('capture.title')} top>
      <div className="capture">
        <textarea
          autoFocus
          className="capture-input"
          value={text}
          rows={3}
          placeholder={t('capture.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (text.trim()) save();
              else onClose();
            }
          }}
        />
        <div className="capture-foot">
          <div className="capture-hint">{t('capture.hint')}</div>
          <button type="button" className="button primary small" disabled={!text.trim()} onClick={save}>
            {t('capture.save')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
