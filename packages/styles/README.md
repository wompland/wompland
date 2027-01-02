# @wompland/styles

The look that every womp shares: fonts, type scale and daisyUI's components in the WompLand style.

A womp's style sheet imports it, then its own theme, and names the files that hold its markup:

```css
@import '@wompland/styles/womp.css';
@import './daisyui-theme.css';
@source '../ui';
```

The theme file is a copy from the WompLand branding toolkit and holds the womp's own colors.

Pages use daisyUI's class names, and the styles here change how those look:

- `input`, `select`, `textarea` and `file-input` have a `base-content` border, and an `error` one with
  `aria-invalid="true"`. Their text is large enough that a phone does not zoom in on the focus.
- An unchecked `checkbox`, `radio` and `toggle` has the same dark border.
- `btn` and `badge` have no text below 13px.
- `alert` is a box with a thick left edge in the color of `alert-warning`, `alert-error`,
  `alert-success` or `alert-info`. Wrap its content in one element.

Any Tailwind utility on the element still wins. Two classes are our own:

- `caps-label`: the small uppercase label of a field or a group.
- `logo-light` and `logo-dark`: show the logo that fits the person's color scheme.
