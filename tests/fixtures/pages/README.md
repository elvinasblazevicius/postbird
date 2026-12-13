# Synthetic vacancy pages

Every file here was written for the tests. None is a copy of an organization's page: each reproduces
only the markup structure and the field labels a reader in `src/lib/feeds/` depends on (which label
sits in which kind of element, whether its value is on the same line or the next, where on the page
the facts stand). The vacancy texts, titles, numbers and addresses are invented; addresses use
example.org. Do not paste real pages into this folder: the repository is public.

| File | Layout it reproduces |
| --- | --- |
| `filled-notice.html` | a recruitment site's page for a vacancy that has been filled: navigation, title, posting date, one sentence |
| `facts-with-colons.html` | a fact list of "Label: value" items (location, grade, posting and closing dates) |
| `apply-before-in-header.html` | the closing date in the page header under the apply button, day first, with a time zone; a skills list |
| `label-then-value.html` | label and value in separate elements, value on the next line, no colon |
| `label-then-value-deadline.html` | the same layout with "Deadline to apply" and a grade |
| `label-then-value-no-place.html` | the same layout where the duty station is "Organisation-wide" |
| `facts-at-the-end.html` | a long description first, the labelled facts in an "Additional Information" block at the end |
| `assets-list.html` | a list of criteria closed by "will be considered as strong assets.", place under a heading, day-first deadline |
| `workday-fields.json` | a recruitment system's job data whose description lists fields as label / value paragraphs |
| `workday-long-country.json` | the same job data with a long formal country name and a two-letter country code |
| `workday-end-date.json` | the same job data with an end date and no stated deadline |
