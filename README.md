# eKelas Usahawan — Learning & Impact Portal

Version 12.0.0 adds a phone layout. Version 11 added monthly reminders, mentor-only alerts and an English / Bahasa Malaysia setting. Version 8 added a Coursera-style learning player for participants on top of the version 7 learning and monitoring product. It contains no demonstration users, participants, courses, videos, assessments, attendance, business records or testimonials.

## Phone layout (version 12)

Most participants use the portal on a phone. Below 650px wide:

- **Tab bar:** a bar at the bottom of the screen replaces the menu button. Participants get Learning, Business, Profile and Settings. Mentors and administrators get their four main pages plus **More**, which opens the full menu. Alert counts show on the tabs. The bar hides during a timed quiz and while a lesson is open.
- **Lessons:** Previous and Next stay pinned to the bottom of the screen while reading.
- **Tables:** each row becomes a card with every value labelled, so nothing is hidden off the side of the screen. This covers the WhatsApp reminder and View profile buttons in Needs attention, and the mentor's note on queried social media figures.
- **Forms:** pop-up forms fill the screen and keep Cancel and Save at the bottom. Text boxes use 16px text so iPhones do not zoom in, number fields open the number keypad (except net profit, which can be negative) and the phone number field opens the phone keypad.
- Larger desktop and tablet screens keep the existing layout.

## Reminders, mentor alerts and language (version 11)

- **Who gets alerts:** only the participant's assigned mentor (People & access → Mentor). Other mentors in the cohort and administrators are not alerted. Alerts cover mentor-graded work to grade and social media figures to check. If a participant moves to another mentor, the previous mentor's unread alerts for them close and the new mentor is alerted to anything still waiting. A participant with no mentor triggers no alert, so assign one to every participant.
- **Where alerts appear:** a count beside the menu item (Assignments, Social media checks, My business, My learning), a dot on the menu button and a count in the browser tab title. Alerts about social media figures clear themselves once nothing from that participant is left to check.
- **Participant reminders:** from the 1st of each month, My learning and My business show a banner until last month's business update (and social media figures, for participants who track social media) is published. It counts down to the 10th, then shows as overdue. Queried social media figures and newly graded assignments also show as banners.
- **Remind on WhatsApp:** in Programme overview → Needs attention, the participant's mentor can open WhatsApp with a ready message in the participant's language. The portal records who sent it and when, and shows this to the mentor and to administrators. Administrators can send reminders only to participants with no mentor, so each participant hears from one person. The phone number comes from the business profile; Malaysian numbers such as 012-345 6789 are converted to +60 automatically.
- **Language:** Account & settings → Language switches between English and Bahasa Malaysia, and the choice follows the account to other devices. The sign-in page and the first profile set-up also have a switch. Participant screens are translated; most staff screens stay in English for now. Stored values (sales channels, sectors, states) stay in English so the dashboards still group them correctly. Translations live in `i18n.js` and should be reviewed by a native speaker.
- **Email reminders** are not sent; they need a custom SMTP sender first (see Email confirmation below).

## Baselines, monthly updates and social media (version 10)

- **Sign-up baseline:** at first sign-up the participant gives rough figures for the month before joining: sales, costs, net profit (filled in as sales minus costs), employees, customers, online or WhatsApp orders and the channels they sell through. Estimates are expected; customers and online orders may be left blank.
- **Who can enter figures:** the participant, or their mentor or an admin on their behalf (from the participant's profile: **Edit sign-up baseline** and **Add monthly update**). The database records who entered each record.
- **Monthly update:** due on the 10th of the following month, with the same estimate-friendly fields.
- **Social media (TikTok, Instagram, Facebook):** with consent, the participant adds followers, posts, views or reach and engagements from each app's insights, plus a screenshot, at sign-up and every month. Screenshots are shrunk in the browser (about 100–200 KB) and stored privately in the `m-social-evidence` bucket; stakeholders never see them.
- **Mentor checks:** **Social media checks** lists each month's updates beside their screenshots, with big changes flagged, so the mentor can **Verify** or **Query** them. Queried updates show the note to the participant.
- **Storage:** admins clear screenshots verified more than 90 days ago from the same page. The numbers are kept.
- **Engagement rate** = engagements ÷ views (or reach) × 100 for the month. Engagements ÷ followers was not used because it exceeds 100% on TikTok.
- **Dashboard:** the **Digital & social** tab shows participants using social media, typical follower growth since sign-up, monthly engagements, engagement rate, updates verified, platforms, online share of sales and sales channels.

## Dashboard (version 9)

The programme overview is organised around one **reporting month**. Monthly business updates for a month are due on the **10th of the following month**.

- **Impact:** share of participants with higher sales (and net profit) than at baseline, updates received, typical (median) sales change, average net profit, net profit change for the same participants, jobs created, customer growth, a median sales and profit trend, sales-growth bands, a cohort comparison and consented impact stories.
- **Learning & attendance:** module completion, active learners in the month, assessments passed, attendance, grading backlog (staff only) and course completion.
- **Who we reach:** state, gender, age group, sector and registration status, with every category shown.
- **Needs attention (admins and mentors only):** missing or overdue updates, profit falling two months in a row, no learning for 14 days, attendance below 50% and unfinished business profiles.

All figures are calculated in the database (`m_dashboard_v2`, `m_dashboard_attention`). Stakeholders receive totals only, never names, and any financial figure based on fewer than 3 participants is hidden from them. Money uses medians so one large business cannot distort the picture. Every chart has a "View as table" option and hover or keyboard tooltips.

## Version 8 learning player

- Course player with a collapsible course outline, one item per page and "Go to next item" navigation.
- Videos, readings, workbooks and assessments in any order inside a module. Each required item unlocks the next one, enforced in the database.
- YouTube, Vimeo and Google Drive videos play inside the portal. Share Google Drive videos as “Anyone with the link”. Other links open on their host site.
- Transcript, private notes and downloadable file links beside each item.
- Assessment cover page with pass mark, best grade, attempts, time limit, due date and attempt history.
- Focused quiz mode with a database-enforced timer. Answers submit automatically when time runs out, and unanswered questions score zero. Due dates are shown but late work is still accepted.
- Daily goal (3 items) and points per item to encourage steady progress.
- The main navigation is a drawer: move the pointer to the left edge of the screen or use the menu button.
- Admins order module items with arrows, edit learning items, and set duration, points, transcript, files, time limit and due date.

## Version 7 capabilities

- Admin-issued invitations for mentors, stakeholders and additional administrators.
- Participant self-registration using secure cohort codes.
- Mandatory participant business onboarding after the first sign-in.
- Business profiles with descriptions, sector, baseline month, sales, costs, profit, employees and business goals.
- Private participant profile-photo uploads through Supabase Storage.
- Participant-published monthly sales, costs, profit, customer and employee monitoring.
- Course access assigned by cohort from inside each course workspace.
- Existing and future participants in an authorised cohort receive the course automatically.
- Ordered course modules, with later modules locked until the previous module is complete.
- Assessments locked until required videos, readings and workbooks are completed.
- Single-attempt or multiple-attempt assessment settings.
- Automatic tests and mentor-graded assignments with notifications.
- Filterable dashboard analytics, demographic breakdowns, attendance, learning completion and profit growth.
- Cohort-first People & Access, participant profiles, staff access and invitation history.
- URL-based view persistence, so refreshing or returning to the tab retains the current workspace.
- No email confirmation step: the admin-issued cohort code or staff invitation is the access check, and accounts work immediately.

## Database setup

Run these files in the intended Supabase project's **SQL Editor**, in order:

1. `supabase/migrations/001_m_foundation.sql`
2. `supabase/migrations/002_admin_learning_attendance.sql`
3. `supabase/migrations/003_cohort_signup_assessments.sql`
4. `supabase/migrations/004_product_workflows.sql`
5. `supabase/migrations/005_dashboard_privacy.sql`
6. `supabase/migrations/006_learning_player.sql`
7. `supabase/migrations/007_function_grants.sql`
8. `supabase/migrations/008_submitted_assignments_unlock.sql`
9. `supabase/migrations/009_dashboard_v2.sql`
10. `supabase/migrations/010_baselines_social_media.sql`
11. `supabase/migrations/011_reminders_language.sql`

If migrations 001–010 have already succeeded, run only migration 011. All migrations are idempotent and insert no demonstration programme records.

Every portal-owned table, policy and function uses the `m_` prefix. This keeps portal data separate from the other application using the same Supabase project.

## First administrator

The first administrator remains a trusted manual setup step:

1. In Supabase, open **Authentication → Users** and create the administrator account.
2. Edit `supabase/bootstrap-admin.sql` with the administrator's name and email.
3. Run the statement in SQL Editor.

After this, the administrator can issue mentor, stakeholder and administrator invitations inside **People & Access**. No service-role key or Edge Function is required in the browser.

## Mentor and staff invitation flow

1. Admin opens **People & Access → Staff access**.
2. Admin selects **Invite mentor**, enters the name, email, role and expiry.
3. The portal generates a secure, one-time invitation link.
4. Admin shares that link privately with the intended person.
5. The invitee sets their own password using the exact invited email address.
6. The account is created with the role selected by the administrator and the staff member is signed in straight away.

Only administrators can create staff invitations. The invitation is email-bound, expires, and cannot be reused after acceptance. Because no confirmation email is sent, the invitation code itself is the proof of identity: share it only with the invitee, and use short expiries for administrator invitations.

## Participant registration and onboarding

1. Admin creates a programme and cohort.
2. Admin opens the cohort and generates a participant signup code.
3. Participant creates an account with that code.
4. Supabase assigns the participant to the matching cohort.
5. The participant is signed in immediately and must complete their business profile and baseline.
6. Learning and monthly monitoring unlock after onboarding is complete.
7. Admin assigns a mentor from the cohort workspace.

## Course access and learning flow

1. Admin creates a course workspace.
2. Admin adds ordered modules.
3. Each module contains required or optional videos, readings and workbooks, plus assessments, in any order. Use the arrows to reorder items.
4. For each assessment the admin sets the pass mark, attempts (blank = unlimited), optional time limit, optional due date and points.
5. Admin selects **Manage cohort access** from inside the course.

To retire a course, use **Hide from participants** (reversible). **Delete course** permanently removes its modules, items, quizzes and every participant submission, grade, progress record and note in it; the confirmation lists what will be lost and asks for the course name. Modules, learning items and quizzes have the same delete option, with **Unpublish instead** as the reversible choice.
6. All participants in the authorised cohort receive the course automatically.
7. Participants complete the course in sequence:
   - later modules remain locked until the previous module is complete;
   - inside a module, each item stays locked until every earlier required item is finished (content completed, assessments passed);
   - mentor-graded work unlocks the next item as soon as it is submitted, whether or not it has been graded; automatic quizzes must be passed;
   - points and the “passed” status still require a pass, and a timed attempt that runs out without being submitted counts as a used attempt.

Multiple-choice and checkbox questions are graded automatically. Short answers, long answers and assignment links enter the assigned mentor's grading queue.

## Business monitoring

Participants can publish one record per reporting month containing:

- sales or revenue;
- operating costs;
- net profit, including a negative result;
- customer count;
- employee count;
- business notes and changes;
- an optional, consented impact story.

Publishing the same month again updates that month's record.

## Email confirmation (switched off)

The portal does not use email confirmation. Supabase's built-in email sender is for testing only. It is heavily rate-limited, and its messages were not reaching Taylor's mailboxes. Access is already controlled by admin-issued cohort codes and staff invitations, which are consumed by the `m_auth_signup_code` and `m_auth_staff_invite` triggers when the account is created.

Required Supabase setting: **Authentication → Sign In / Providers → Email → Confirm email = off**.

Consequences to be aware of:

- Email ownership is not proven. Signup forms ask for the email twice to reduce typos.
- Password recovery and magic links still need email, so the sign-in page asks people to contact an administrator instead. Configure custom SMTP (Authentication → Emails → SMTP settings) before re-enabling any email-based flow.
- Accounts created while confirmation was on stay unconfirmed until marked confirmed in Supabase.

## Auth redirect URLs

The website sends the current deployed website address to Supabase for auth redirects. Supabase must also allow that address:

1. Open **Supabase → Authentication → URL Configuration**.
2. Set the production Vercel URL as the **Site URL**.
3. Add the same address to **Redirect URLs**.
4. Do not use a localhost Site URL for production testing.

The exact address expected by the running portal is also displayed under **Account & system**.

## Connection configuration

The selected Supabase project URL and publishable browser key are stored in `portal.config.json`. Publishable keys are expected to be visible in browser applications; security comes from Authentication, database functions and Row Level Security.

Never place a service-role key in this repository, Vercel or browser code.

## Role access

| Role | Intended access |
| --- | --- |
| Admin | Dashboard analytics, programmes, cohorts, staff invitations, participant profiles, mentor assignment, course authoring, cohort course access, attendance, grading and reports |
| Mentor | Assigned participant profiles, manual grading, attendance and reports |
| Stakeholder | Aggregated statistics for authorised cohorts only. No access to individual participant records; financial averages are hidden below 3 participants |
| Participant | Own profile, assigned learning path, private notes, assessments and monthly business monitoring |

## Run and deploy

- `npm start` — local server at `http://localhost:3000`
- `npm run check` — syntax and production validation
- `npm run build` — creates the static `dist` folder for Vercel

Redeploy to Vercel after running migration 011. No package installation is required.

## Current limitations

- Assignment submissions currently accept a shareable file or document URL rather than uploading full assignment files.
- Downloadable stakeholder report generation remains a later phase.
- Social-media monitoring remains optional and consent-based. Review `SOCIAL_MEDIA_MONITORING_RECOMMENDATION.md` before implementation.
