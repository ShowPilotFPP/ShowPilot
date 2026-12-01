# Settings › Help & FAQ

Questions and answers for your viewer page, such as how to hear the music, how to request a song, or where to park. You write them once here and every template can show them.

## Showing them on your page

Put one of these placeholders in your template (see [Viewer page templates](help:templates)):

| Placeholder | Shows |
|---|---|
| `{HELP}` | The questions, one under another. Tapping a question opens its answer. |
| `{HELP_BUTTON}` | A **Help & FAQ** button. Tapping it opens the questions in a pop-up. |

You can use both on one page. In the Visual Designer, add the **Help & FAQ** block and pick **The questions, on the page** or **A Help & FAQ button**. The Visual Designer's own **FAQ** block is different: its questions belong to that one page.

Both work on a phone. While every question is hidden, `{HELP}` and the button don't show at all.

Changes show the next time a viewer page loads.

## Starter questions

ShowPilot starts you off with five questions. Edit them to suit your show:

- **How do I hear the music?** and **Where can I park?** start **hidden**, because they need your own details. Replace the text in [square brackets], such as your radio station, then choose **Show**.
- **How do I request a song?**, **Why hasn't my request played yet?** and **Can I listen on my phone?** are shown straight away. Check they match how you run your show.

The list marks questions that still have [brackets] to fill in.

## The list

Each question shows whether it's shown or hidden, and whether it has an image.

- **↑** and **↓** change the order on the page.
- **Hide** takes a question off the viewer page without deleting it; **Show** puts it back.
- **Edit** opens it; **Delete** removes it for good.

## Adding or editing a question

Choose **+ Add a question**, or **Edit** on a question.

| Setting | What it does |
|---|---|
| **Question** | What viewers tap, up to 200 characters. |
| **Answer** | Shown when the question is opened, up to 4,000 characters. The **Preview** underneath shows how it will look. |
| **Image (optional)** | A picture above the answer, such as a photo of where to park or of the radio dial. **Upload image** takes a JPEG, PNG, GIF or WebP from your computer. **Remove image** takes it off. |
| **Describe the image** | Read out by screen readers in place of the picture. |
| **Hidden** | Keeps the question off the viewer page. |

Then choose **Save question**.

### Formatting answers

Answers are plain text with a few extras:

- A blank line starts a new paragraph.
- Lines starting with `- ` become a bulleted list.
- `**bold**` and `*italic*`.
- `[link text](https://example.com)` makes a link. Links to other websites open in a new tab.
- `{audio-timing-icon}` shows the icon of the phone player's **Audio timing** button, so viewers know which button to tap. **Insert Audio timing icon** under the answer puts it where your cursor is.

HTML isn't allowed in answers; it shows as typed.

## Styling

The questions use your page's font and text color. For the class names and color settings your template's CSS can use, see **📖 Template reference** in the Template Editor.
