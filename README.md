# Emberwell

Exported from Explainedit — site `demo-food-beverage-v1`, template `food-beverage-v1`.

## Install

1. Zip this folder (the zip must contain the folder, not its loose contents).
2. WordPress → Appearance → Themes → Add New → Upload Theme → Activate.
3. Appearance → Editor → Templates → Front Page.

## Editing

The page is 13 section blocks:

- **Header & navigation** (`site-header`) — 18 editable fields
- **Hero section** (`hero`) — 30 editable fields
- **Our story** (`story`) — 23 editable fields
- **Menu** (`menu`) — 118 editable fields
- **Signature dishes** (`signatures`) — 28 editable fields
- **Meet the chef** (`chef`) — 17 editable fields
- **Photo gallery** (`gallery`) — 21 editable fields
- **In the press** (`press`) — 8 editable fields
- **Private dining** (`private`) — 21 editable fields
- **Reservation form** (`reserve`) — 67 editable fields
- **Visit us** (`visit`) — 17 editable fields
- **Frequently asked questions** (`faq`) — 16 editable fields
- **Footer** (`site-footer`) — 35 editable fields

Select a section and its text and images appear in the right-hand sidebar.
Sections can be reordered, deleted, and re-inserted from the block inserter
(search the section's name).

## What is NOT editable in WordPress

Layout and CSS. They live in `assets/site.css` and `sections/*.html`, and are
meant to be edited there, in code, by a developer.

A slot that appears in two sections (a phone number in both the header and the
footer, say) is a separate field in each — changing one does not change the other.
