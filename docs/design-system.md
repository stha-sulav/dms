# DMS design system

Use a cool slate canvas, white or slate surfaces, and teal for primary actions. Keep borders quiet, shadows restrained, and labels explicit. Use theme tokens through Tailwind utilities so components work in both appearances.

## Colour tokens

| Token | Light | Dark |
| --- | --- | --- |
| `background` / `foreground` | `#F8FAFC` / `#0F172A` | `#0F172A` / `#F8FAFC` |
| `card`, `popover` / their foregrounds | `#FFFFFF` / `#0F172A` | `#1E293B` / `#F8FAFC` |
| `primary` / `primary-foreground` | `#0F766E` / `#FFFFFF` | `#2DD4BF` / `#0F172A` |
| `primary-hover` | `#115E59` | `#5EEAD4` |
| `primary-soft`, `secondary` / their foregrounds | `#F0FDFA` / `#134E4A` | `#134E4A` / `#CCFBF1` |
| `muted` / `muted-foreground` | `#F8FAFC` / `#64748B` | `#28364A` / `#94A3B8` |
| `accent` / `accent-foreground` | `#14B8A6` / `#0F172A` | `#14B8A6` / `#0F172A` |
| `border` | `#E2E8F0` | `#334155` |
| `input` | `#64748B` | `#7F91AA` |
| `ring` | `#0F766E` | `#2DD4BF` |

Use `border-border` for decorative dividers and `border-input` when the outline identifies an interactive control. The sidebar tokens already alias card, primary, primary soft, border, and ring tokens.

### Status

The cells list base, soft background, text, and border in that order. Pair soft backgrounds with the listed text colour. Add an explicit status label or an icon with an accessible name.

| Status | Light | Dark |
| --- | --- | --- |
| Success | `#16A34A`, `#F0FDF4`, `#166534`, `#15803D` | `#4ADE80`, `#143425`, `#BBF7D0`, `#4ADE80` |
| Warning | `#D97706`, `#FFFBEB`, `#92400E`, `#B45309` | `#FBBF24`, `#3D2B13`, `#FDE68A`, `#FBBF24` |
| Destructive | `#DC2626`, `#FEF2F2`, `#B91C1C`, `#DC2626` | `#DC2626`, `#422326`, `#FCA5A5`, `#F87171` |
| Information | `#2563EB`, `#EFF6FF`, `#1E40AF`, `#2563EB` | `#60A5FA`, `#1A3052`, `#BFDBFE`, `#60A5FA` |
| Neutral | `#64748B`, `#F1F5F9`, `#475569`, `#64748B` | `#94A3B8`, `#28364A`, `#CBD5E1`, `#94A3B8` |

For success, warning, information, and neutral, use `bg-{status}-soft`, `text-{status}-foreground`, and `border-{status}-border` with the status name written as a literal in the component so Tailwind detects the classes. Use `bg-destructive-soft text-destructive border-destructive-border` for destructive messages. For solid destructive controls, pair `bg-destructive` with `text-destructive-foreground` (`#FFFFFF` in light and `#450A0A` in dark). The original red is also available as `destructive-base`.

### Charts

| Token | Light | Dark |
| --- | --- | --- |
| `chart-1` (teal) | `#0F766E` | `#2DD4BF` |
| `chart-2` (blue) | `#1D4ED8` | `#93C5FD` |
| `chart-3` (amber) | `#A16207` | `#FBBF24` |
| `chart-4` (violet) | `#7E22CE` | `#C4B5FD` |
| `chart-5` (rose) | `#BE123C` | `#FDA4AF` |

Keep series assignments consistent. Use labels or legends, units, and distinguishable line styles or markers. Where accurate reading matters, provide text values. Series colours carry no clinical meaning.

## Typography and spacing

Geist and Geist Mono use the existing Next.js font setup. Use the type utilities on individual components and preserve semantic heading order. Values below give font size, line height, and weight.

| Use | Tailwind utility | Size / line height / weight |
| --- | --- | --- |
| Display | `text-dms-display` | 36 / 40 px / 700 |
| H1 | `text-dms-h1` | 30 / 36 px / 600 |
| H2 | `text-dms-h2` | 24 / 32 px / 600 |
| H3 | `text-dms-h3` | 20 / 28 px / 600 |
| Card heading | `text-dms-card-heading` | 16 / 24 px / 600 |
| Body | `text-dms-body` | 16 / 24 px / 400 |
| Label | `text-dms-label` | 14 / 20 px / 500 |
| Secondary | `text-dms-secondary` | 14 / 20 px / 400 |
| Caption | `text-dms-caption` | 12 / 16 px / 400 |
| Metric | `text-dms-metric sm:text-dms-metric-lg tabular-nums` | 28 / 36 px or 32 / 40 px / 600 |

Use spacing steps `1, 2, 3, 4, 5, 6, 8, 10, 12, 16` from Tailwind for 4, 8, 12, 16, 20, 24, 32, 40, 48, and 64 px. Use `rounded-sm` (6 px) for small elements, `rounded-md` or `rounded-lg` (8 px) for standard controls, `rounded-xl` (12 px) for cards, and `rounded-2xl` (16 px) for larger containers. Use small shadows on elevated surfaces. Popovers and dialogs can use the existing component shadows.

## Theme and component usage

- The root layout wraps its content in the shared `ThemeProvider`. `next-themes` applies the stored or resolved theme before hydration. The initial default is Light, and the only value stored under `dms-theme` is the appearance preference. System follows `prefers-color-scheme` as it changes.
- The shared `ThemeSelect` is available on the current home route. It has a visible label, native keyboard interaction, and a 44 px minimum height. It becomes active after hydration. Future screens can reuse it inside the existing provider.
- Reuse shared components for state, keyboard behavior, and semantics. Prefer at least 44 × 44 px for frequent touch controls. Label icon-only buttons. Leave room around focus outlines, especially near overflow boundaries.
- Check text contrast at 4.5:1 for normal text and 3:1 for large text. Check required boundaries and focus indicators at 3:1. Test both themes with keyboard navigation, zoom, and reduced motion. Recheck contrast whenever adding opacity or placing foregrounds on different surfaces.
- Use `motion-safe:` for optional loading or decorative motion. The global reduced-motion rule limits transitions and animations on existing components.
