'use client';

import { LiveStatus } from '@/components/common/LiveStatus';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useMask } from '@/lib/dashboard/MaskContext';
import { REPLY_LANGUAGES } from '@/lib/mitra-chat/languages';
import { SPEECH_CHOICES, SPEECH_VOICES, type SpeechChoice } from '@/lib/speech/select';
import { DICTATION_LANGUAGES, type Preferences, type PreferencesPatch } from '@/lib/preferences/schema';
import { OPEN_SHORTCUTS_EVENT } from '@/lib/shortcuts/shortcuts';
import { ShortcutsEditor } from './ShortcutsEditor';
import rowStyles from '@/app/(app)/settings/Settings.module.css';
import styles from './PreferencesPanel.module.css';

const LANGUAGE_LABELS: Record<(typeof DICTATION_LANGUAGES)[number], string> = {
  auto: 'Match my browser',
  'en-IN': 'English (India)',
  'en-US': 'English (US)',
  'en-GB': 'English (UK)',
  'hi-IN': 'Hindi',
  'ta-IN': 'Tamil',
  'te-IN': 'Telugu',
  'bn-IN': 'Bengali',
  'mr-IN': 'Marathi',
  'gu-IN': 'Gujarati',
  'kn-IN': 'Kannada',
  'ml-IN': 'Malayalam',
  'pa-IN': 'Punjabi',
};

const SPEECH_LABELS: Record<SpeechChoice, string> = {
  auto: 'Best available (from your AI keys)',
  gemini: 'Google Gemini voices',
  sarvam: 'Sarvam voices (Indian languages)',
  openai: 'OpenAI voices',
  browser: "This device's voice",
};

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={rowStyles.switch} onClick={() => onChange(!checked)} />;
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className={rowStyles.row}>
      <div className={rowStyles.rowText}>
        <p className={rowStyles.rowLabel}>{label}</p>
        <p className={rowStyles.rowHint}>{hint}</p>
      </div>
      {children}
    </div>
  );
}

interface PreferencesPanelProps {
  readonly prefs: Preferences;
  readonly onPrefs: (patch: PreferencesPatch) => void;
  readonly error: string | null;
  readonly saved: boolean;
}

/** Display, chat input and keyboard settings, including changing the shortcut keys. */
export function PreferencesPanel({ prefs, onPrefs, error, saved }: PreferencesPanelProps) {
  const { masked, setMasked } = useMask();
  const router = useRouter();
  // The app shell reads the shortcut keys on the server, so a saved change needs a refresh to take effect without a reload.
  useEffect(() => {
    if (saved) router.refresh();
  }, [saved, router]);

  return (
    <div className={styles.root}>
      <section className={rowStyles.section} aria-labelledby="display-title">
        <h2 id="display-title" className={rowStyles.sectionTitle}>
          Display &amp; privacy
        </h2>
        <p className={rowStyles.sectionIntro}>Privacy-friendly defaults for when you are working in public.</p>
        <div className={rowStyles.rows}>
          <Row label="Hide portfolio values by default" hint="Starts every session with amounts hidden. The ₹ button in the top bar still toggles them.">
            <Switch
              label="Hide portfolio values by default"
              checked={prefs.display.hideValuesByDefault}
              onChange={(v) => {
                onPrefs({ display: { hideValuesByDefault: v } });
                // Preview it now: the values on screen follow the switch, so you can see what it does.
                setMasked(v);
              }}
            />
          </Row>
        </div>
        <p className={styles.preview} aria-live="polite">
          Right now amounts are <strong>{masked ? 'hidden' : 'visible'}</strong> on this device.
        </p>
      </section>

      <section className={rowStyles.section} aria-labelledby="chat-title">
        <h2 id="chat-title" className={rowStyles.sectionTitle}>
          Chat input
        </h2>
        <p className={rowStyles.sectionIntro}>How typing and dictation behave in the Mitra chat. These apply the next time you open or send in the chat.</p>
        <div className={rowStyles.rows}>
          <Row label="Send with Enter" hint="On: Enter sends, Shift+Enter adds a new line. Off: Ctrl/Cmd+Enter sends and Enter adds a new line.">
            <Switch label="Send with Enter" checked={prefs.chat.sendOnEnter} onChange={(v) => onPrefs({ chat: { sendOnEnter: v } })} />
          </Row>
          <Row label="Mitra replies in" hint="The language Mitra answers in and reads aloud. Match what I write follows the language of your question, including Hinglish.">
            <select
              className={rowStyles.select}
              aria-label="Mitra reply language"
              value={prefs.chat.replyLanguage}
              onChange={(e) => onPrefs({ chat: { replyLanguage: e.target.value as Preferences['chat']['replyLanguage'] } })}
            >
              {REPLY_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.id === 'auto' || l.native === l.label ? l.label : `${l.label} (${l.native})`}
                </option>
              ))}
            </select>
          </Row>
          <Row
            label="Gemini Decision checks"
            hint="Uses Google's Gemini Decision model with your own Gemini key to sharpen Auto model routing and to check each reply for advice-giving wording (a warning in the System log, never your text). Your prompts and Mitra's replies are sent to Google, so it is off by default."
          >
            <Switch label="Gemini Decision checks" checked={prefs.chat.decisionChecks} onChange={(v) => onPrefs({ chat: { decisionChecks: v } })} />
          </Row>
          <Row
            label="Listen voice"
            hint="Who reads Mitra's replies aloud. Gemini, Sarvam and OpenAI voices use your own saved key for that provider and sound natural; Anthropic has no voice service. With no matching key, or on this device's voice, Listen uses your browser's voice."
          >
            <div className={styles.controlStack}>
              <select
                className={rowStyles.select}
                aria-label="Listen voice provider"
                value={prefs.chat.speechProvider}
                onChange={(e) => onPrefs({ chat: { speechProvider: e.target.value as SpeechChoice, speechVoice: '' } })}
              >
                {SPEECH_CHOICES.map((c) => (
                  <option key={c} value={c}>
                    {SPEECH_LABELS[c]}
                  </option>
                ))}
              </select>
              {prefs.chat.speechProvider !== 'auto' && prefs.chat.speechProvider !== 'browser' ? (
                <select
                  className={rowStyles.select}
                  aria-label="Listen voice name"
                  value={prefs.chat.speechVoice}
                  onChange={(e) => onPrefs({ chat: { speechVoice: e.target.value } })}
                >
                  <option value="">Default ({SPEECH_VOICES[prefs.chat.speechProvider].default})</option>
                  {SPEECH_VOICES[prefs.chat.speechProvider].voices.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          </Row>
          <Row label="Dictation language" hint="Language used by the microphone button. Match my browser follows the reply language above when one is set. Your browser handles the speech recognition.">
            <select
              className={rowStyles.select}
              aria-label="Dictation language"
              value={prefs.chat.dictationLanguage}
              onChange={(e) => onPrefs({ chat: { dictationLanguage: e.target.value as Preferences['chat']['dictationLanguage'] } })}
            >
              {DICTATION_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_LABELS[l]}
                </option>
              ))}
            </select>
          </Row>
        </div>
      </section>

      <section className={rowStyles.section} aria-labelledby="shortcuts-title">
        <h2 id="shortcuts-title" className={rowStyles.sectionTitle}>
          Keyboard shortcuts
        </h2>
        <p className={rowStyles.sectionIntro}>Search with Ctrl/⌘ K, jump to any page with G then a key, and change any of the keys below.</p>
        <div className={rowStyles.rows}>
          <Row label="Enable keyboard shortcuts" hint="Turns the global shortcuts on or off. Typing in a field never triggers them.">
            <Switch label="Enable keyboard shortcuts" checked={prefs.shortcuts.enabled} onChange={(v) => onPrefs({ shortcuts: { enabled: v } })} />
          </Row>
        </div>
        <ShortcutsEditor bindings={prefs.shortcuts.bindings} onChange={(bindings) => onPrefs({ shortcuts: { bindings } })} />
        <button type="button" className={styles.link} onClick={() => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT))}>
          View all shortcuts <span aria-hidden="true">(or press ?)</span>
        </button>
      </section>

      {error ? (
        <p className={`${rowStyles.status} ${rowStyles.error}`} role="alert">
          {error}
        </p>
      ) : null}
      <LiveStatus className={rowStyles.status}>{!error && saved ? 'Saved' : null}</LiveStatus>
    </div>
  );
}
