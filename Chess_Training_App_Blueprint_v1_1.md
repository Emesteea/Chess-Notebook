# Personal Chess Training App
## Product and Engineering Blueprint v1.1

**Status:** Developer-ready working baseline  
**Prepared:** 18 December 2026  
**Amended:** 19 December 2026  
**Product:** Single-user, chess-only learning and training application

## 1. Purpose

The app helps one learner improve overall chess skill, knowledge, and understanding through lessons, positions, games, exercises, and deliberate practice. The learner supplies and organizes the material. The app provides a progressive syllabus, interactive chessboards, training modes, honest performance records, and recoverable local storage.

The curriculum should feel like a well-organized academic syllabus: challenges contain units, chapters, lessons, topics, and other named sections in a sequence the learner controls. The app must not impose a fixed number of levels or a mandatory curriculum template.

Completion remains under the learner's control. Finishing a Puzzle, Line, or Game training run automatically marks that entry complete; the learner may manually reopen any entry by marking it incomplete. Training results remain separate records, and the app must not infer chess mastery or an overall rating from completion or scores.

## 2. Scope and authority

### 2.1 First-release scope

- Multiple chess challenges for one user.
- A challenge directory, challenge creation, and a nested syllabus.
- Mixed lists of syllabus Items and chess content.
- Six content types: Item, Puzzle, Line, Diagram, Game, and Note.
- Interactive boards with legal moves, move comments, and board markings.
- Train and Analyse workflows for Puzzles, Lines, and Games; Analyse for Diagrams.
- Manual completion, activity-specific performance records, and dashboard summaries.
- Single-item creation and template-based bulk import.
- Local-first data storage with export and restore.

### 2.2 Out of scope for this release

- General-purpose learning or non-chess exercises.
- Multiple user profiles, collaboration, online accounts, and cloud synchronization.
- Chess-engine evaluation or automatic judgment of unplayed moves. Analyse means manual board exploration and annotation.
- An automatically generated or locked curriculum.
- AI-generated lessons or training plans.
- Native desktop or mobile packaging.

### 2.3 Requirement precedence

This blueprint records the current chess-only product direction and decisions confirmed by the user. Earlier Personal Learning Platform blueprints are reference material for useful concepts such as recoverable storage, data integrity, and training history. Their broader multi-subject and multi-profile requirements do not apply unless added back through a future decision.

## 3. Product concepts

| Concept | Meaning |
|---|---|
| Challenge | A named chess learning programme with dates, description, and a syllabus. The app can hold multiple challenges. |
| Entry | Any direct child of a challenge or Item: an Item, Puzzle, Line, Diagram, Game, or Note. |
| Item | A titled container. It can contain child Items and any of the five content types. Items may be nested without a fixed depth limit. |
| Content element | A Puzzle, Line, Diagram, Game, or Note attached directly to a challenge or an Item. |
| Training session | One run through a Puzzle, Line, or Game. Sessions append to history and are not overwritten by later sessions. |
| Move annotation | A comment, arrow, circle, or highlight attached to a board position or move. An annotation is editable and deletable but has no completion state. |
| Completion | A manual status set by the learner for a challenge, Item, or content element. It is independent of performance. |

The challenge itself is the root container. The same Add and Import menus are available at the challenge root and inside every Item.

## 4. Navigation and primary flow

```text
Open app
  └─ Challenge directory
       ├─ New Challenge → Challenge form → Challenge contents
       └─ Open Challenge → Challenge contents
            ├─ Add one → choose Item, Puzzle, Line, Diagram, Game, or Note
            ├─ Import batch → download/fill template → preview → save
            └─ Open Item → same contents, Add, Import, and sorting at the next level
```

### 4.1 Challenge directory

The first screen is primarily a challenge directory. It includes a prominent **New Challenge** action, the user's existing challenges, and sorting controls. Challenge cards show the title, manual completion state, and a direct-child completion count such as `3/10 complete`. Summary statistics may appear as supporting information; they must not displace the challenge list as the screen's main purpose.

### 4.2 Challenge form

Challenge name is required. Description, objective, start date, and target date are optional. Date values must be stored without timezone shifts. A new challenge opens as an empty container with Add and Import actions.

### 4.3 Challenge and Item contents

The challenge and each Item display a single mixed list of direct child entries. An entry's type is visible through a label or icon. Selecting an Item opens its own mixed list. Breadcrumbs provide a clear route back to the challenge or parent Item.

## 5. Lists, tiles, sorting, and completion display

### 5.1 Tile content

- **Item tile:** title, completion state, and direct-child completion count.
- **Puzzle, Line, Diagram, Game tile:** title, type, and completion state.
- **Note tile:** title, short content preview, and completion state.
- **Challenge card:** title, completion state, and direct-child completion count.

Leaf content shows **Complete** or **Incomplete**. A container shows a count such as `3/10 complete`, where the numerator is the number of direct child entries marked complete, either manually or after a completed Puzzle, Line, or Game training run. The denominator is the number of direct child entries. A nested Item has its own count. Counts are summaries; they never change the completion state of the container or its children. A container with no children shows its own completion state rather than `0/0`.

### 5.2 Sorting

Sorting applies to direct siblings in the current challenge or Item. The default is **Manual order**, supporting drag-and-drop syllabus sequencing. The sort menu also provides:

- Title A–Z.
- Title Z–A.
- Recently modified.
- Oldest modified.

Title sorting is case-insensitive and number-aware, so `Lesson 2` sorts before `Lesson 10`. The selected sort mode is retained for that list. Sorting does not alter parent relationships or completion records.

## 6. Shared content actions and lifecycle

Every challenge, Item, Puzzle, Line, Diagram, Game, and Note can be opened, edited, deleted, and marked complete or incomplete. Puzzle, Line, and Game entries are also marked complete automatically when a training run reaches the end. The learner can manually reopen any entry. The Add action creates one entry. The Import action creates multiple entries from a downloadable template.

### 6.1 Deletion

Deleting a Challenge deletes that Challenge and all of its active entries. Deleting an Item deletes that Item and all descendant Items and content from the active syllabus. The app must show a confirmation that identifies the subtree being deleted. Past training history is retained with enough content/version information to interpret its results. Permanent removal of retained history is a separate, clearly described action.

### 6.2 Editing and history

Editing a title or content updates the current record. Changes to a Puzzle solution, Line PGN, or Game PGN create a new content version or snapshot. Earlier sessions remain associated with the version used during practice. An edit must not rewrite past results.

### 6.3 Completion

Completion is available independently on every challenge, Item, and content element. A fully completed Puzzle, Line, or Game training run marks only that entry complete. Starting or repeating practice never clears an existing completion state. The learner can manually reopen any entry; a later fully completed training run marks that exercise complete again. A parent may be complete while some children are incomplete, and child completion never completes a parent. Accuracy is feedback, not a completion threshold. Opening a Note or studying a Diagram does not automatically complete it.

Move comments and other move annotations can be edited or deleted. They do not have a completion control.

## 7. Content type requirements

### 7.1 Item

An Item is a titled container tile. Creating it requires a title. It has no fixed curriculum level or special lesson behavior. It can contain any number of child Items and any combination of Puzzle, Line, Diagram, Game, and Note entries. Its Add and Import actions are identical to those at the challenge root. The nesting depth has no product-imposed limit.

### 7.2 Puzzle

**Purpose:** Solve a chess exercise from a specific position and compare moves with a saved solution.

**Create fields:** Puzzle name, starting position FEN, solution PGN, and a side-to-solve field. The side field defaults from the FEN's side-to-move value and must be validated against it. Optional fields may include motif/theme, difficulty, tags, hints, and source.

**Solve mode:** Solve is the default when opening a Puzzle. The board starts from the saved FEN and remains idle until the learner selects **Start solving**. The timer starts with that action. The learner enters moves on an interactive legal-move board. The app checks moves against the saved solution. For a multi-move solution, it automatically plays the opponent's replies from the solution PGN, then waits for the learner's next move. An incorrect move receives clear feedback and supports retry or reveal. Reaching the end of the solution completes the run and marks the Puzzle complete. The app records mistakes, retries, hints, time, accuracy, and outcome.

**Analyse mode:** Analyse allows legal move exploration from the puzzle position and shows saved move comments and board annotations. Comments on saved solution moves can be edited or deleted. Scratch analysis moves are temporary. Trying another candidate restores the selected analysis anchor position and clears the previous scratch continuation. Returning to Solve starts from the original puzzle FEN. Analysis does not count as a solving attempt.

The first release uses one principal accepted solution line per Puzzle. Additional accepted branches can be added as a later enhancement. The app does not use an engine to decide whether an unlisted move is objectively good.

**Bulk fields:** Parent path, puzzle name, position FEN, solution PGN; optional metadata columns are documented in the import template.

### 7.3 Line

**Purpose:** Study and practise a named opening route, main line, variation, or branch.

**Create fields:** Line name and PGN are required. Every Line PGN starts from the standard initial chess position, including any shared opening moves. A side-to-train choice is saved as the Line's default and can be changed for a session. Optional fields may include tags, source, and notes.

One Line record represents one named repertoire route. Separate variations or branches are separate Line entries, typically placed under the same syllabus Item. Repeated common opening moves are retained in each PGN to keep every route independently trainable. Training starts from move one in the first release; starting from a later move may be added later.

**Train mode:** Train is the default when opening a Line. The board remains idle until the learner selects **Start training**, which starts the timer. The learner selects White or Black, or uses the saved default. The app replays the other side's moves from the PGN and asks the learner to recall the selected side's moves. It gives feedback on incorrect moves and supports retry or reveal. Reaching the end of the line completes the run and marks the Line complete. It hides comments, annotations, and unplayed future moves. App replies use a brief pause and move animation.

**Analyse mode:** Analyse displays the move list and saved comments. The learner can navigate the line, add or edit comments, and use board markings. Training follows the saved route; alternative repertoire choices should be represented as separate Lines in the first release.

**Bulk fields:** Parent path, Line name, PGN, and side-to-train default, plus optional metadata.

### 7.4 Diagram

**Purpose:** Save and display one chess position as a static study diagram.

**Create fields:** Diagram name and FEN are required. Notes/caption, tags, and source are optional. Show a validated board preview before saving.

**View:** Display the saved position without allowing moves to change the stored position. Board flipping and copying the FEN are available.

**Analyse:** Open an interactive board from the saved FEN for manual legal-move exploration. Comments and board markings can be saved as an attached analysis or discarded. The original Diagram FEN remains unchanged. Diagram analysis has no answer checking or scored result.

**Bulk fields:** Parent path, Diagram name, FEN, and optional notes/caption and metadata.

### 7.5 Game

**Purpose:** Import, replay, train, and manually analyse a complete chess game.

**Create/import fields:** Full-game PGN is required. A user-entered title is optional; otherwise use a useful title based on PGN metadata or an automatic label. Parse player names and available headers such as event, date, and result. When player names are absent, display `White` and `Black`. Provide a show/hide player-name control while keeping piece color clear.

If the PGN contains a valid starting-position FEN and setup header, use and preserve it. Otherwise, start from the standard chess position.

**Train mode:** Train is the default. The board remains idle until the learner selects **Start training**, which starts the timer. The learner chooses a side or uses the saved side-to-train default. The app replays the opponent's moves and asks the learner to recall the selected player's moves. It hides comments, annotations, unplayed future moves, and the game result until training is complete. Reaching the end completes the run and marks the Game complete. It provides feedback, retry or reveal, delayed replies, and move animation.

**Analyse mode:** Show the full game, PGN comments, and annotations. The learner can replay moves, add/edit comments, and use board markings. Editing analysis does not rewrite previous training results.

**Bulk fields:** Parent path, full-game PGN, optional title, and optional side-to-train default. Player metadata is parsed from PGN headers.

### 7.6 Note

**Purpose:** Store a lesson, explanation, reminder, or other chess learning text.

**Create fields:** Title and content are required. Support basic text formatting: headings, bold, italics, hyperlinks, numbered lists, and bullet lists. The content editor safely sanitizes pasted/formatted content.

**Tile and view:** The tile shows the title and a short content preview. Opening it shows the complete note in a readable view with a clear return, edit, and completion action. Long notes must never be inaccessible because of preview truncation.

Autosave with a visible save status is the default. Note completion means the learner has reviewed it. Notes remain separate content records; move comments stay attached to moves. Image attachments are outside the first-release baseline unless added later.

**Bulk fields:** Parent path, Note title, and Note content, with optional tags/source.

## 8. Shared chessboard, training, and analysis behavior

### 8.1 Rules and board

All interactive boards use a maintained chess rules library for legal move validation, promotion, PGN parsing, and FEN validation. The app must not implement chess rules from scratch. The board is responsive and supports move input, orientation changes, clear move navigation, and readable sizing.

### 8.2 Move replies and animation

When the app replies during training, use a short pause (initial target approximately 300 ms) followed by a subtle move animation. Respect the operating system's reduced-motion preference. Animation must not block further interaction after it completes.

### 8.3 Board markings

Chessboards support arrows between squares, square circles/highlights, and clearing individual or all markings, using familiar chess-board gestures. Saved comments and PGN annotations appear in Analyse and remain hidden in Train. Temporary marks created during a training session are session-local and cleared when the session ends; saved analysis markings persist with the relevant content or analysis.

### 8.4 Comments and notes

Comments attach to a move or position in a Line, Game, Puzzle solution, or saved Diagram analysis. Train never displays saved comments/annotations that would reveal the lesson. Analyse displays them. A Note is full lesson content and follows its own view/edit flow.

## 9. Training records and performance feedback

### 9.1 Session record

Training is opt-in: opening a Puzzle, Line, or Game does not start a session or timer. The learner starts with **Start solving** for a Puzzle and **Start training** for a Line or Game. If the learner leaves or changes mode before attempting a move, the empty run is discarded silently and no session is saved. After the learner attempts at least one move, correct or incorrect, leaving prompts for confirmation; if confirmed, the run is saved as incomplete. A run that reaches the end is saved as completed even when hints or reveal were used. Each saved run records content ID and version, mode, side trained, start/end time, duration, outcome, expected user moves, moves correct on first try, incorrect move submissions, mistakes, retries, and hints used.

One session/run is one attempt. A wrong move is a mistake within that attempt; a retry does not create a second session. The UI may show both attempt count and move-level mistakes.

### 9.2 Accuracy

For a completed training session:

`First-try accuracy = expected user moves played correctly on the first try ÷ total expected user moves × 100`

Display the percentage with its denominator or enough context to understand it. Report mistakes, retries, and hints separately. Notes and Diagrams have no scored accuracy.

### 9.3 Latest and best records

Keep the complete session history. Show both:

- **Latest:** the most recent completed session.
- **Best:** the completed session with the highest first-try accuracy; ties use fewer mistakes, then shorter duration.

The user can view dates and full details. Best/latest are derived from saved sessions and never overwrite one another.

### 9.4 Completion and performance

Training accuracy does not determine completion. A learner can manually complete or reopen any entry regardless of accuracy. Finishing Puzzle, Line, or Game training automatically completes only that exercise. Completing a retry leaves the entry complete; retries remain separate session records.

## 10. Dashboard and statistics

The home screen prioritizes the challenge directory. Challenge cards show completion and a direct-child count. A secondary dashboard area may summarize recent learning and performance.

The app reports recorded facts, including:

- Challenges and content completed manually or through a finished training run.
- Direct child completion counts at challenge and Item level.
- Training sessions, attempts, time, and recent activity.
- Puzzle mistakes, retries, hints, solve outcomes, and accuracy.
- Line/Game sessions, side trained, first-try move accuracy, and mistakes.
- Latest and best session for each practiced Puzzle, Line, and Game.
- Analyse/study time as a separate activity from scored practice when session tracking is enabled.

Do not combine these into an invented overall chess-strength score. Every percentage must follow the formula in Section 9.2 and be scoped to the activity and side trained.

## 11. Bulk import and downloadable templates

Provide a downloadable Excel workbook with a separate sheet for each type: Items, Puzzles, Lines, Diagrams, Games, and Notes. Each sheet includes a sample row, clear required/optional labels, and instructions. Import begins at the current challenge or Item; a Parent Path column can identify a deeper destination within that challenge. A blank Parent Path means the current location.

| Sheet | Required columns | Optional columns |
|---|---|---|
| Items | Parent Path, Item Title | Description |
| Puzzles | Parent Path, Puzzle Name, Position FEN, Solution PGN | Side to Solve, Theme, Difficulty, Tags, Hints, Source |
| Lines | Parent Path, Line Name, PGN, Side to Train | Tags, Source, Notes |
| Diagrams | Parent Path, Diagram Name, FEN | Caption/Notes, Tags, Source |
| Games | Parent Path, PGN | Title, Side to Train |
| Notes | Parent Path, Note Title, Note Content | Tags, Source |

The import workflow must:

1. Let the user download the compatible template from the Import flow.
2. Read and validate the workbook without changing saved data.
3. Show a preview with destination paths, record counts, duplicate warnings, and row-level errors.
4. Allow correction or removal of rows before commit.
5. Validate Item paths and FEN/PGN content. Line PGNs start from the standard position. Puzzle PGN is interpreted from that row's FEN. Game PGN metadata is parsed when present.
6. Commit the accepted batch transactionally. A failed commit leaves no partial batch.
7. Report which records were created and any rows that need correction.

Duplicates are surfaced for review. The app must not silently overwrite existing content. Notes in the first release import as formatted plain text; any unsupported spreadsheet formatting is identified in the preview.

## 12. Storage, privacy, and recovery

Use local-first browser storage for the first release. Structured records are stored in IndexedDB. Core learning content remains on the user's device; the app does not transmit it to a server without an explicit user action. The application must provide:

- Full data export in a documented, versioned format.
- Full restore/import with validation and a preview of backup metadata.
- A safety export or backup before a destructive full restore.
- Visible save, export, restore, and error status.
- Schema versioning and migrations so later application updates can preserve data.

Automatic backup to a chosen folder may be added where browser support and permission allow it. Downloadable export/restore remains the reliable fallback. Cloud sync and automatic GitHub sync are outside the first-release scope.

## 13. Data model and integrity rules

The implementation may choose the database schema, but it must preserve these entities and relationships:

| Record | Key data and relationships |
|---|---|
| Challenge | ID, name, description, dates, manual completion, timestamps. Owns root-level entries. |
| Content Entry | ID, challenge ID, optional parent Item ID, type, title, sort order, completion, timestamps, current version. |
| Item | Content Entry with child entries. Children must belong to the same challenge; cycles are impossible. |
| Puzzle | Content Entry plus starting FEN, solution PGN, solver side, optional tags/hints/source. |
| Line | Content Entry plus standard-start PGN, side-to-train default, optional metadata. |
| Diagram | Content Entry plus FEN, notes/caption, saved analysis references. |
| Game | Content Entry plus PGN and parsed headers, side-to-train default, player-name display setting. |
| Note | Content Entry plus sanitized rich-text content. |
| Annotation | Content ID/version, move or position reference, comment and/or board markings, timestamps. Never completable. |
| Training Session | Content ID/version, side, timing, move results, mistakes, retries, hints, outcome, derived accuracy. Append-only. |
| Import Batch | Source file metadata, created IDs, validation summary, timestamp. |

Stable IDs are used for records. Parent/child references must remain valid. All queries and mutations are scoped to the selected challenge. Related writes use transactions. Deleting a parent removes its active descendant entries together while retained training sessions preserve a sufficient snapshot of their content version.

## 14. Technical requirements

- Browser-based responsive application for desktop-first use.
- Local-first persistence through IndexedDB or an equivalent browser database.
- Modular separation between interface, application services, content models, chess board/rules, training sessions, imports, and backup/restore.
- Chess move legality and PGN/FEN behavior provided by maintained libraries; do not implement a chess rules engine from scratch.
- Chessboard component supports legal move input, navigation, orientation, arrows, highlights, and annotations.
- Review component licensing, accessibility, and maintenance status before selecting a board library.
- Sanitize formatted note content before rendering; never execute pasted scripts or active embedded content.
- Keep prior session results interpretable when users edit content.

## 15. Implementation sequence

1. **Foundation:** app shell, challenge directory, challenge form, local database, export/restore foundation.
2. **Syllabus and lifecycle:** mixed lists, recursive Items, sorting, edit/delete, manual completion, counters.
3. **Board foundation:** legal moves, FEN/PGN parsing, responsive board, comments and markings.
4. **Study content:** Diagram, Note, Line, and Game creation and Analyse flows.
5. **Training:** Puzzle, Line, and Game Train modes; side selection; replies, feedback, animations, session records.
6. **Import and dashboards:** downloadable workbook templates, preview/validation, statistics, latest/best records.
7. **Integration and release:** data migration, backup/restore recovery, accessibility, documentation, and acceptance review.

Implementation steps are a recommended sequence. Each feature is complete only when creation, editing, deletion, persistence, validation, and relevant history behavior work together.

## 16. Acceptance criteria

### Challenge and syllabus

- Create multiple challenges, open each, and add content at the challenge root.
- Create nested Items at arbitrary depth; every level offers the same Add/Import types.
- Store mixed content in one sibling list and sort without changing hierarchy.
- Display direct child completion counts and leaf completion states correctly.
- Keep completion independent for each challenge, Item, and content entry. A completed Puzzle, Line, or Game run marks that exercise complete; users can manually reopen it. No parent/child completion cascades occur.
- Deleting an Item confirms and removes all active descendants while retaining past session history.

### Content and board

- Create and validate a Puzzle from FEN and solution PGN; Solve starts at FEN and app replies from the solution sequence.
- Analyse a Puzzle without changing the saved puzzle or counting a practice attempt.
- Create a Line with a standard-start PGN; Train recalls the selected side's moves and hides comments and future moves.
- Create a Diagram from FEN; normal view is static and Analyse opens an interactive scratch board.
- Import a Game PGN; player metadata is detected or falls back to White/Black; Train hides comments, future moves, and result.
- Create and read a formatted Note; preview tiles never hide the full content.
- Add, edit, and delete comments/board marks. Comments have no completion control.
- Legal moves, promotion, orientation, move navigation, annotations, and reduced-motion behavior work on supported screens.

### Practice, statistics, and imports

- Start timers only after the learner explicitly starts training. Discard runs with no attempted user move without prompting or saving an incomplete session; after an attempted move, confirm before leaving and retain the incomplete result.
- Save completed and abandoned sessions without overwriting earlier history. Completing a Puzzle, Line, or Game run marks that exercise complete; additional runs remain separate practice records.
- Calculate accuracy using first-try correct user moves divided by expected user moves.
- Show latest and best completed sessions with the stated tie-breaks.
- Keep accuracy separate from mastery and avoid a combined chess-strength rating; completion may be set manually or by finishing an interactive exercise.
- Download the import workbook; preview row paths and validation errors; reject invalid PGN/FEN; commit a valid batch without partial writes.
- Export and restore data successfully; failed restore leaves current data intact.

## 17. Working assumptions and later decisions

The following defaults are suitable for the first implementation and can be revised through a later amendment:

- A Puzzle's side-to-solve field defaults from and must agree with the FEN side to move.
- One Line record represents one named route; alternative routes are separate Line records with shared opening moves repeated.
- The first release trains from the start of each Line and supports one principal Puzzle solution line.
- Game training hides the final result until completion.
- Board replies use an initial delay near 300 ms and subtle animation; reduced-motion preference is honored.
- Manual board analysis has no engine evaluation.
- Downloadable `.xlsx` workbook is the initial bulk-import format; additional formats may be added later.
- Local automatic folder backup is optional where supported; manual export/restore is required.

The following points can be confirmed during implementation planning without blocking the product model: exact optional Challenge fields; whether templates also need CSV equivalents; the final board component and its license; and whether automatic local-folder backup is included in the first release.

## 18. Reference material

Prior blueprints reviewed as design history: `Personal_Learning_Platform_Full_Project_Blueprint_v1.docx`, `Personal_Learning_Platform_Blueprint_v1_1.docx`, `Personal_Learning_Platform_Blueprint_v1_3.docx`, and `Personal_Learning_Platform_Blueprint_v2_0_Draft.docx`. The current user-confirmed chess-only scope governs this blueprint; the earlier documents are not treated as instructions to the developer.
