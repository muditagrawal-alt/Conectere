# Conectere design system

## Direction

**Botanical Folio** — an editorial, field-notes-inspired interface for a practical LinkedIn outreach tool. The panel
should feel like a well-kept working folio: warm paper, fine sepia rules, restrained botanical color, clear records,
and no ornamental detail that competes with the next action.

## Palette

| Token | Light | Use |
|---|---|---|
| `--bg` | `#F1E7CF` | Warm field-paper canvas |
| `--surface` | `#F8F3E7` | Contact records, fields, and content plates |
| `--surface-2` | `#E7DCC4` | Inset controls and quiet supporting surfaces |
| `--border` | `#C8B99D` | Fine paper rules |
| `--border-strong` | `#8A785D` | Emphasis and form boundaries |
| `--text` | `#20241E` | Primary graphite ink |
| `--text-2` | `#4A5644` | Secondary leaf ink |
| `--text-3` | `#625D51` | Tertiary labels and metadata |
| `--accent` | `#426B42` | Leaf green for primary actions and selection |
| `--danger` | `#A82F24` | Restrained scarlet for errors and over-limit states |
| `--ok` | `#315C38` | Completed and successful states |
| `--warn` | `#765016` | Caution and follow-up states |

Dark mode preserves the same paper-and-botanical character with graphite-green surfaces, cream ink, and lifted green
controls. State colors remain distinct from decorative accents.

## Typography and shape

- System sans-serif remains the reading and control face for reliable browser rendering.
- Georgia is reserved for the Conectere wordmark and contact names, adding an editorial register without reducing
  operational scanability.
- Compact rectangular controls and 3–4 px corners replace generic pill-heavy decoration. Status chips remain rounded
  where their meaning benefits from a compact badge.
- Thin, warm rules and flat plates define records; avoid elevation as the primary hierarchy cue.

## Composition and interaction

- The LinkedIn side panel remains an **Operate** surface: a person record, current outreach stage, then the message
  controls and explicit next action.
- The Compose stage rail reflects actual local state only: Profile → Draft → Sent → Replied. It never advances just
  because the user viewed a screen.
- People, Tracker, and Settings retain the existing tab/navigation model and all keyboard, focus, and reduced-motion
  behavior.
- Green identifies the primary action, selected state, or successful progress. Scarlet is reserved for attention
  states rather than general brand decoration.
- Existing functionality and user-controlled sending behavior take precedence over visual changes.

## Mark

The original Conectere mark is a small botanical sprout on field paper, enclosed by a fine folio rule. Its editable
source is [conectere-mark.svg](./extension/icons/conectere-mark.svg); the manifest's PNG sizes are generated from
this same mark.
