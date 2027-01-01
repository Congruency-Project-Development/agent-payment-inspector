# Stage 2 browser accessibility manual protocol

Automated Playwright and axe checks do not replace this protocol or a human accessibility audit. Use only synthetic `valid-complete-evidence` data. Record each step, browser, date, result and limitation in the Task 5 evidence.

## Keyboard and focus (execute locally in each available browser)

1. Load the static page without a pointer. Confirm the initial explanation, profile, conclusions and proof limits are readable before the controls.
2. Press Tab repeatedly through all six paste controls, six file controls, evaluation time, Validate and Reset. Confirm DOM order is logical and every focused control has a visible indicator.
3. Press Shift+Tab through the same controls. Confirm reverse order and no keyboard trap.
4. Submit with Enter before evaluation time. Confirm the error summary receives focus and explains the missing evidence without echoing imported content.
5. Fill the synthetic evidence, focus Validate and press Enter. Confirm the results heading receives focus and VALID, missing evidence, replay and timeline are readable.
6. Tab to export confirmation and press Space. Confirm the download button becomes enabled. Tab to it and press Enter. Confirm the exact local download and logical focus on the export heading.
7. Activate Reset with keyboard. Confirm all imported content, result state, preview and confirmation are cleared and focus returns to the page heading.
8. Repeat at 320 CSS-pixel width, at 200% and 400% text size, at 320 CSS-pixel width with 200% text size, and at 200% and 300% page zoom in a window that is 320 CSS pixels wide at 100% zoom. Confirm no two-dimensional scrolling, clipping, loss of controls or obscured focus.
9. Enable reduced motion. Confirm no nonessential animation or transition runs.

## NVDA + Firefox (requires Windows; not available in this macOS process)

1. Repeat keyboard steps 1–7 with NVDA running. Verify labels, instructions, result headings, conclusion text and single polite status announcement.
2. Verify missing evidence, replay limits and proof limits are announced as text, not conveyed by colour alone.
3. Record NVDA and Firefox versions and any repeated or missing announcement. Do not substitute axe for this step.

## VoiceOver + Safari (requires human Safari/VoiceOver session)

1. Repeat keyboard steps 1–7 with VoiceOver running. Verify landmarks, headings, labels, error summary, result focus and restrained status announcement.
2. Verify file controls, confirmation and download remain operable and that raw imported strings are never announced as results.
3. Record VoiceOver, Safari and macOS versions and any focus or announcement issue. Playwright WebKit is not a VoiceOver certification.

## High contrast, zoom and reflow (execute available local checks; record platform limits)

1. Enable forced-colors/high-contrast mode. Confirm text, control boundaries, state icons/text and focus indicator remain visible.
2. Repeat at 200% and 400% zoom and 320 CSS-pixel width. Confirm 24×24 CSS-pixel targets and no two-dimensional scrolling.
3. Record actual operating-system support and results. Browser emulation does not certify every operating-system high-contrast theme.
