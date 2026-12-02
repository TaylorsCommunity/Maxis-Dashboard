(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const opt = (value, label, selected = false) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
  const state = {
    client: null, session: null, member: null, page: 'overview', authMode: 'signin',
    cohortId: null, courseId: null, moduleId: null, assessmentId: null,
    submissionId: null, sessionId: null, participantId: null, participantProfileId: null,
    generatedCode: null, generatedStaffInvite: null, peopleTab: 'cohorts',
    filters: { month: '', programme: '', cohort: '', state: '', sort: 'count_desc' }, dashTab: 'impact', charts: {},
    peopleFilters: { search: '', programme: '', state: '', sort: 'name' },
    courseFilters: { search: '', sort: 'newest' },
    itemId: null, quiz: false, attempt: null, quizTimer: null, rail: null,
    outlineOpen: !window.matchMedia('(max-width: 900px)').matches, collapsedModules: new Set(), resourceCache: new Map(), assessmentCache: new Map()
  };
  const DAILY_GOAL = 3;

  // ---------- Language (phase 4) ----------
  // English / Bahasa Malaysia changes only what people see. Strings are keyed by their English text in i18n.js and
  // fall back to English when no translation exists yet. Stored values (channels, sectors, states) stay in English.
  const I18N = window.PORTAL_I18N || {};
  const LANGUAGES = [['en', 'English'], ['ms', 'Bahasa Malaysia']];
  function storedLang() { try { return localStorage.getItem('ekelas-lang') === 'ms' ? 'ms' : 'en'; } catch { return 'en'; } }
  state.lang = storedLang();
  function t(text, vars) {
    const source = String(text ?? ''); let out = state.lang === 'ms' && I18N.ms?.[source] != null ? I18N.ms[source] : source;
    if (vars) out = out.replace(/\{(\w+)\}/g, (match, key) => (key in vars ? String(vars[key]) : match));
    return out;
  }
  const tx = (text, vars) => esc(t(text, vars));
  // Messages from the database, Supabase Auth or a thrown Error: exact entries first, then patterns
  // such as "Add the TikTok follower count."
  function tMsg(message) {
    const text = String(message ?? ''); if (state.lang !== 'ms') return text;
    if (I18N.ms?.[text] != null) return I18N.ms[text];
    const match = (I18N.msPatterns || []).find(([pattern]) => pattern.test(text));
    return match ? text.replace(match[0], match[1]) : text;
  }
  const locale = () => (state.lang === 'ms' ? 'ms-MY' : 'en-MY');
  function applyLang(lang) {
    state.lang = lang === 'ms' ? 'ms' : 'en'; document.documentElement.lang = state.lang;
    try { localStorage.setItem('ekelas-lang', state.lang); } catch { /* storage unavailable: the choice lasts for this visit */ }
    document.querySelectorAll('[data-i18n]').forEach(el => { if (!el.dataset.i18nSource) el.dataset.i18nSource = el.textContent.trim(); el.textContent = t(el.dataset.i18nSource); });
  }
  // Re-rendering in another language keeps what people already typed (files excepted).
  function captureForms() { return [...$('content').querySelectorAll('form[id]')].map(form => ({ id: form.id, values: [...form.elements].filter(el => el.name && el.type !== 'file').map(el => [el.name, el.value, ['checkbox', 'radio'].includes(el.type) ? el.checked : null]) })); }
  function restoreForms(saved) {
    saved.forEach(({ id, values }) => {
      const form = $(id); if (!form) return;
      values.forEach(([name, value, checked]) => { const el = [...form.elements].find(f => f.name === name && (checked === null || f.value === value)); if (!el) return; if (checked === null) el.value = value; else el.checked = checked; });
      form.querySelectorAll('[data-use-platform]').forEach(box => { const fields = box.closest('.platform-block')?.querySelector('[data-platform-fields]'); if (fields) fields.hidden = !box.checked; });
    });
  }

  const navigation = {
    admin: [['overview', 'Programme overview', 'overview'], ['people', 'People & access', 'people'], ['learning', 'Courses & modules', 'learning'], ['grading', 'Assignments', 'grading'], ['social', 'Social media checks', 'social'], ['attendance', 'Live attendance', 'attendance'], ['reports', 'Reports', 'reports']],
    mentor: [['overview', 'Mentor overview', 'overview'], ['people', 'My mentees', 'people'], ['grading', 'Assignments', 'grading'], ['social', 'Social media checks', 'social'], ['attendance', 'Live attendance', 'attendance'], ['reports', 'Reports', 'reports']],
    stakeholder: [['overview', 'Programme overview', 'overview'], ['reports', 'Reports', 'reports']],
    participant: [['learning', 'My learning', 'learning'], ['business', 'My business', 'business'], ['profile', 'My profile', 'people']]
  };
  // Phone tab bar (shown below 650px wide): each role's main destinations with short labels.
  // Anything not listed stays in the menu drawer, opened from "More".
  const TABBAR = {
    admin: [['overview', 'Overview', 'overview'], ['people', 'People', 'people'], ['learning', 'Courses', 'learning'], ['grading', 'Grading', 'grading']],
    mentor: [['overview', 'Overview', 'overview'], ['people', 'Mentees', 'people'], ['grading', 'Grading', 'grading'], ['social', 'Social', 'social']],
    stakeholder: [['overview', 'Overview', 'overview'], ['reports', 'Reports', 'reports'], ['account', 'Settings', 'settings']],
    participant: [['learning', 'Learning', 'learning'], ['business', 'Business', 'business'], ['profile', 'Profile', 'people'], ['account', 'Settings', 'settings']]
  };
  const typeLabels = { video: 'Video', reading: 'Reading', workbook: 'Workbook', automatic: 'Graded quiz', mentor: 'Mentor-graded assignment', mixed: 'Graded assessment', multiple_choice: 'Multiple choice', checkboxes: 'Checkboxes', short_text: 'Short answer', long_text: 'Long answer', file_url: 'Assignment link' };

  function icon(name) {
    const paths = {
      overview: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
      people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 1 3-3.87"/>',
      learning: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
      attendance: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 15l2 2 5-5"/>',
      reports: '<path d="M3 3v18h18"/><path d="M7 16l4-4 3 3 5-7"/>',
      grading: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
      business: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18"/>',
      plus: '<path d="M12 5v14M5 12h14"/>', lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
      video: '<polygon points="5 3 19 12 5 21 5 3"/>', reading: '<path d="M2 5h6a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2z"/><path d="M22 5h-6a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h7z"/>',
      workbook: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
      test: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
      outline: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
      transcript: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h4M13 10h4M7 14h10"/>',
      notes: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
      files: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 18v-6M9 15l3 3 3-3"/>',
      calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      repeat: '<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
      star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
      target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
      check: '<path d="M20 6L9 17l-5-5"/>',
      trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
      social: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-4-.9L3 20l1.1-4A8.4 8.4 0 1 1 21 11.5z"/>',
      arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
      settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
      more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'
    };
    return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.overview}</svg>`;
  }

  function toast(message) { const el = $('toast'); el.textContent = tMsg(message); el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 3800); }
  function initials(name) { return String(name || 'TC').split(/\s+/).filter(Boolean).slice(0, 2).map(v => v[0]).join('').toUpperCase(); }
  function dateLabel(value) { if (!value) return t('Not provided'); const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }); }
  function money(value) { const amount = Number(value || 0); return `RM ${amount.toLocaleString(locale(), { maximumFractionDigits: 0 })}`; }
  function head(title, description, eyebrow = 'PORTAL', actions = '') { return `<div class="page-head"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`; }
  function empty(title, description, iconName = 'overview') { return `<div class="empty-product">${icon(iconName)}<h2>${esc(title)}</h2><p>${esc(description)}</p></div>`; }
  function stat(label, value, note, tone = '') { return `<div class="stat ${tone}"><span class="label">${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`; }
  function modal(id, title, description, body, submit = 'Save') { return `<dialog id="${id}"><form id="${id}-form"><div class="modal-head"><div><h2>${esc(title)}</h2><p>${esc(description)}</p></div><button class="close-btn" type="button" data-close-dialog aria-label="${tx('Close')}">×</button></div><div class="modal-body">${body}<div class="form-error" role="alert" hidden></div><div class="form-actions"><button class="secondary" type="button" data-close-dialog>${tx('Cancel')}</button><button class="primary" type="submit">${esc(submit)}</button></div></div></form></dialog>`; }
  function setFormError(form, message = '') { const box = form?.querySelector('.form-error'); if (!box) return false; box.textContent = tMsg(message); box.hidden = !message; if (message) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return true; }
  async function rows(table, columns = '*', configure = q => q) { const { data, error } = await configure(state.client.from(table).select(columns)); if (error) throw error; return data || []; }
  async function count(table, configure = q => q) { const { count: total, error } = await configure(state.client.from(table).select('*', { count: 'exact', head: true })); if (error) throw error; return total || 0; }
  async function rpc(name, args) { const { data, error } = await state.client.rpc(name, args); if (error) throw error; return data; }
  async function save(operation, message) { const { error } = await operation; if (error) throw error; toast(message); }
  function redirectUrl() { return `${location.origin}${location.pathname}`; }
  function checkSignupFields(data) {
    if (String(data.email).trim().toLowerCase() !== String(data.confirm_email).trim().toLowerCase()) throw new Error('The email addresses do not match.');
    if (data.password !== data.confirm_password) throw new Error('The passwords do not match.');
  }
  function signupError(error, codeMessage) {
    const text = String(error?.message || '');
    if (/already (been )?registered|already exists/i.test(text)) return new Error('An account already exists for this email address. Use Sign in instead.');
    // The m_auth_* triggers reject the insert if the code expired or was used up between validation and signup.
    if (/database error saving new user/i.test(text)) return new Error(codeMessage);
    return error;
  }

  function applyRoute() {
    const query = new URLSearchParams(location.search);
    if (query.get('staffInvite')) { state.authMode = 'staff'; state.pendingInviteCode = query.get('staffInvite'); }
    const raw = location.hash.startsWith('#') ? location.hash.slice(1) : location.hash;
    if (!raw || raw.includes('access_token=') || raw.includes('error_description=')) return;
    const route = new URLSearchParams(raw);
    if (route.get('page')) state.page = route.get('page');
    state.cohortId = route.get('cohort') || null; state.courseId = route.get('course') || null;
    state.moduleId = route.get('module') || null; state.assessmentId = route.get('assessment') || null;
    state.submissionId = route.get('submission') || null; state.sessionId = route.get('session') || null;
    state.participantProfileId = route.get('participant') || null;
    state.itemId = route.get('item') || null; state.quiz = route.get('quiz') === '1'; state.dashTab = route.get('tab') || 'impact';
  }
  function syncRoute() {
    if (!state.member) return;
    const params = new URLSearchParams(); params.set('page', state.page);
    [['cohort', state.cohortId], ['course', state.courseId], ['module', state.moduleId], ['assessment', state.assessmentId], ['submission', state.submissionId], ['session', state.sessionId], ['participant', state.participantProfileId], ['item', state.itemId], ['quiz', state.quiz ? '1' : null], ['tab', state.page === 'overview' && state.dashTab !== 'impact' ? state.dashTab : null]].forEach(([key, value]) => { if (value) params.set(key, value); });
    const url = new URL(location.href); url.searchParams.delete('staffInvite'); url.hash = params.toString(); history.replaceState(null, '', url);
  }
  function resetDetails() { state.cohortId = null; state.courseId = null; state.moduleId = null; state.assessmentId = null; state.submissionId = null; state.sessionId = null; state.participantProfileId = null; state.generatedCode = null; state.generatedStaffInvite = null; state.itemId = null; state.quiz = false; state.attempt = null; state.rail = null; }

  function langSwitch() { return `<div class="lang-switch" role="group" aria-label="${tx('Language')}">${LANGUAGES.map(([id, label]) => `<button type="button" lang="${id}" data-set-lang="${id}" class="${state.lang === id ? 'active' : ''}" aria-pressed="${state.lang === id}">${label}</button>`).join('')}</div>`; }
  function renderLogin(message = '', type = '') {
    $('sidebar').hidden = true; document.body.classList.add('no-nav', 'signed-out'); hideTabbar(); setNav(false); $('account-control').hidden = true;
    const signin = state.authMode === 'signin'; const participant = state.authMode === 'signup'; const staff = state.authMode === 'staff';
    const signinForm = `<form id="password-login"><label class="field">${tx('Email')}<input type="email" name="email" autocomplete="email" required></label><label class="field">${tx('Password')}<input type="password" name="password" autocomplete="current-password" required minlength="8"></label><button class="primary" type="submit">${tx('Sign in')}</button></form><p class="help-text">${tx('Forgot your password? Contact your programme administrator.')}</p>`;
    const participantForm = `<form id="participant-signup"><div class="form-grid"><label class="field full">${tx('Cohort signup code')}<input name="signup_code" required autocomplete="off" placeholder="EKU-XXXXXXXXXXXX" style="text-transform:uppercase"><small>${tx('This determines which cohort you join.')}</small></label><label class="field full">${tx('Full name')}<input name="display_name" required minlength="2" autocomplete="name"></label><label class="field">${tx('Email')}<input type="email" name="email" required autocomplete="email"></label><label class="field">${tx('Re-enter email')}<input type="email" name="confirm_email" required autocomplete="off"></label><p class="help-text full">${tx('Your email becomes your sign-in, so check it carefully. Your account is ready as soon as it is created.')}</p><label class="field">${tx('Password')}<input type="password" name="password" required minlength="8" autocomplete="new-password"></label><label class="field">${tx('Confirm password')}<input type="password" name="confirm_password" required minlength="8" autocomplete="new-password"></label></div><button class="primary" type="submit">${tx('Create participant account')}</button></form>`;
    const staffForm = `<form id="staff-signup"><div class="form-grid"><label class="field full">${tx('Invitation code')}<input name="staff_invite_code" required value="${esc(state.pendingInviteCode || '')}" placeholder="STAFF-XXXXXXXXXXXXXXXX" style="text-transform:uppercase"></label><label class="field">${tx('Invited email address')}<input type="email" name="email" required autocomplete="email"></label><label class="field">${tx('Re-enter email')}<input type="email" name="confirm_email" required autocomplete="off"></label><label class="field">${tx('Password')}<input type="password" name="password" required minlength="8" autocomplete="new-password"></label><label class="field">${tx('Confirm password')}<input type="password" name="confirm_password" required minlength="8" autocomplete="new-password"></label></div><button class="primary" type="submit">${tx('Create staff account')}</button></form>`;
    $('content').innerHTML = `<div class="auth-layout"><section class="auth-card auth-wide"><div class="auth-top"><div class="eyebrow">${tx('LEARNING & IMPACT PORTAL')}</div>${langSwitch()}</div><h1>${tx(signin ? 'Welcome back' : participant ? 'Join your cohort' : 'Accept staff invitation')}</h1><p>${tx(signin ? 'Sign in to continue to your role-based workspace.' : participant ? 'Create a participant account using the private code supplied by your programme team.' : 'Mentors and stakeholders can register only with an invitation created by an administrator.')}</p><div class="auth-tabs three"><button type="button" data-auth-mode="signin" class="${signin ? 'active' : ''}">${tx('Sign in')}</button><button type="button" data-auth-mode="signup" class="${participant ? 'active' : ''}">${tx('Participant signup')}</button><button type="button" data-auth-mode="staff" class="${staff ? 'active' : ''}">${tx('Staff invitation')}</button></div>${signin ? signinForm : participant ? participantForm : staffForm}<div id="login-message" class="login-message ${esc(type)}" role="alert">${esc(tMsg(message))}</div></section></div>`;
  }

  function renderNoAccess() {
    $('sidebar').hidden = true; document.body.classList.add('no-nav'); document.body.classList.remove('signed-out'); hideTabbar(); setNav(false); $('account-control').hidden = false;
    const email = state.session?.user?.email || ''; $('account-name').textContent = email; $('account-avatar').textContent = initials(email);
    $('content').innerHTML = `<section class="card access-card"><div class="eyebrow">${tx('ACCESS PENDING')}</div><h1>${tx('Your account is not assigned to this portal')}</h1><p>${tx('Participants must register with a cohort code. Mentors and stakeholders must use an administrator-issued staff invitation.')}</p><div class="actions" style="justify-content:center"><button class="secondary" id="retry-access">${tx('Check access again')}</button><button class="secondary" id="pending-signout">${tx('Sign out')}</button></div></section>`;
  }

  // ---------- Reminder badges (phase 3) ----------
  // A count beside a menu item, and a dot on the menu button, only for things addressed to this person:
  // a mentor's alerts are about their own mentees, a participant's are their own updates and grades.
  // Administrators receive no mentor alerts.
  function badgeCounts() {
    const r = state.reminders; if (!r || !state.member) return {};
    const unread = r.unread || {};
    if (state.member.role === 'participant') return { business: (r.expected && (!r.has_update || Number(r.social_missing)) ? 1 : 0) + Number(r.queried || 0), learning: Number(unread.assessment_graded || 0) };
    return { grading: Number(unread.assignment_submitted || 0), social: Number(unread.social_submitted || 0) };
  }
  function applyBadges() {
    const counts = badgeCounts(); let total = 0;
    const badge = n => `<span class="nav-badge"><span aria-hidden="true">${n > 9 ? '9+' : n}</span><span class="sr-only">${tx('{n} to look at', { n })}</span></span>`;
    document.querySelectorAll('#nav [data-page]').forEach(button => {
      const n = Number(counts[button.dataset.page] || 0); total += n; button.querySelector('.nav-badge')?.remove();
      if (n) button.insertAdjacentHTML('beforeend', badge(n));
    });
    // Phone tab bar: a count on each tab, and "More" carries the counts of pages that only live in the drawer.
    const tabbed = new Set([...document.querySelectorAll('#tabbar [data-page]')].map(b => b.dataset.page));
    document.querySelectorAll('#tabbar [data-page], #tabbar [data-tab-more]').forEach(button => {
      const n = button.dataset.tabMore != null ? Object.entries(counts).filter(([page]) => !tabbed.has(page)).reduce((sum, [, v]) => sum + Number(v || 0), 0) : Number(counts[button.dataset.page] || 0);
      button.querySelector('.nav-badge')?.remove(); if (n) button.insertAdjacentHTML('beforeend', badge(n));
    });
    const menu = $('menu-toggle'); if (menu) { menu.classList.toggle('has-alerts', total > 0); menu.title = total ? t('{n} to look at', { n: total }) : ''; }
    document.title = `${total ? `(${total}) ` : ''}eKelas Usahawan | ${t('Learning & Impact Portal')}`;
  }
  async function refreshBadges() {
    if (!state.member) return null;
    const now = new Date();
    try { state.reminders = await rpc('m_my_reminders', { target_month: monthValue(new Date(now.getFullYear(), now.getMonth() - 1, 1)) }); }
    catch (error) { console.warn('Reminders are unavailable until migration 011 is run.', error); state.reminders = null; }
    applyBadges(); return state.reminders;
  }

  function renderShell() {
    const nav = navigation[state.member.role] || [];
    if (state.page !== 'account' && !nav.some(v => v[0] === state.page)) state.page = nav[0]?.[0] || 'overview';
    $('sidebar').hidden = false; document.body.classList.remove('no-nav', 'signed-out'); $('account-control').hidden = false;
    $('account-name').textContent = state.member.display_name; $('account-avatar').textContent = initials(state.member.display_name);
    $('nav').innerHTML = nav.map(([id, label, ico]) => `<button data-page="${id}" class="${state.page === id ? 'active' : ''}">${icon(ico)}<span>${tx(label)}</span></button>`).join('');
    $('crumb').textContent = state.page === 'account' ? t('Account & settings') : t(nav.find(v => v[0] === state.page)?.[1] || 'Portal');
    renderTabbar(nav);
    applyBadges();
  }
  function renderTabbar(nav) {
    const tabs = (TABBAR[state.member.role] || []).filter(([id]) => id === 'account' || nav.some(v => v[0] === id));
    const more = nav.some(([id]) => !tabs.some(tab => tab[0] === id));
    const tab = (attrs, label, ico, active) => `<button type="button" ${attrs} class="${active ? 'active' : ''}" ${active ? 'aria-current="page"' : ''}><span class="tab-icon">${icon(ico)}</span><span class="tab-label">${tx(label)}</span></button>`;
    $('tabbar').innerHTML = tabs.map(([id, label, ico]) => tab(`data-page="${id}"`, label, ico, state.page === id)).join('') + (more ? tab('data-tab-more aria-controls="sidebar" aria-expanded="false"', 'More', 'more', !tabs.some(([id]) => id === state.page)) : '');
    $('tabbar').setAttribute('aria-label', t('Quick navigation')); $('tabbar').hidden = false; document.body.classList.add('has-tabbar');
  }
  function hideTabbar() { $('tabbar').hidden = true; $('tabbar').innerHTML = ''; document.body.classList.remove('has-tabbar'); }

  // ---------- Phone layout helpers ----------
  // Tables become one card per row on phones (CSS), so each cell carries its column heading as a label.
  // Number fields get a numeric keypad. Runs on every change to the page, so dialogs and redrawn panels are covered.
  function enhanceForPhone(root = document) {
    root.querySelectorAll('table:not([data-cards])').forEach(table => {
      if (table.closest('.table-view')) return;
      table.dataset.cards = '';
      const labels = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
      table.querySelectorAll('tbody tr').forEach(row => [...row.children].forEach((cell, index) => {
        if (labels[index]) cell.dataset.label = labels[index];
        else if (cell.querySelector('button, a')) cell.classList.add('cell-actions');
        // A card titled only "2" reads as "Attempt 2".
        if (index === 0 && labels[0] && /^\d+$/.test(cell.textContent.trim())) cell.classList.add('cell-count');
      }));
    });
    root.querySelectorAll('input[type=number]:not([inputmode])').forEach(input => {
      const min = input.getAttribute('min'); const step = input.getAttribute('step') || '';
      if (min !== null && Number(min) >= 0) input.setAttribute('inputmode', step.includes('.') || min.includes('.') ? 'decimal' : 'numeric');
    });
    document.body.classList.toggle('item-open', Boolean(document.querySelector('#content .item-footer')));
  }
  function watchForPhone() {
    let queued = false;
    new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; enhanceForPhone(); }); }).observe(document.body, { childList: true, subtree: true });
  }

  // items: [{ label, count }] as aggregated by m_dashboard_overview.
  // The main navigation is a drawer: it slides in when the pointer reaches the left edge,
  // from the menu button (touch and keyboard), or when focus moves into it.
  function setNav(open) {
    document.body.classList.toggle('nav-open', open); $('sidebar').inert = !open;
    $('menu-toggle')?.setAttribute('aria-expanded', String(open)); $('menu-toggle')?.setAttribute('aria-label', t(open ? 'Close navigation' : 'Open navigation'));
    document.querySelector('#tabbar [data-tab-more]')?.setAttribute('aria-expanded', String(open));
  }
  // Hover/focus tooltips for chart marks ([data-tip]); text is inserted with textContent.
  function initTips() {
    document.addEventListener('pointerover', event => { const target = event.target.closest?.('[data-tip]'); if (target) showTip([[target.dataset.tip]], event.clientX, event.clientY); });
    document.addEventListener('pointerout', event => { if (event.target.closest?.('[data-tip]') && !event.relatedTarget?.closest?.('[data-tip]')) hideTip(); });
    document.addEventListener('focusin', event => { const target = event.target.closest?.('[data-tip]'); if (target) { const box = target.getBoundingClientRect(); showTip([[target.dataset.tip]], box.left + box.width / 2, box.top); } });
    document.addEventListener('focusout', event => { if (event.target.closest?.('[data-tip]')) hideTip(); });
  }
  function initNavDrawer() {
    let openTimer = null; let closeTimer = null;
    $('nav-edge').addEventListener('mouseenter', () => { clearTimeout(closeTimer); openTimer = setTimeout(() => setNav(true), 90); });
    $('nav-edge').addEventListener('mouseleave', () => clearTimeout(openTimer));
    $('sidebar').addEventListener('mouseenter', () => clearTimeout(closeTimer));
    $('sidebar').addEventListener('mouseleave', () => { closeTimer = setTimeout(() => setNav(false), 250); });
    $('menu-toggle').addEventListener('click', event => { const open = !document.body.classList.contains('nav-open'); setNav(open); if (open && event.detail === 0) $('nav').querySelector('button')?.focus(); });
    $('tabbar').addEventListener('click', event => { if (!event.target.closest('[data-tab-more]')) return; const open = !document.body.classList.contains('nav-open'); setNav(open); if (open && event.detail === 0) $('nav').querySelector('button')?.focus(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && document.body.classList.contains('nav-open')) { setNav(false); const more = document.querySelector('#tabbar [data-tab-more]'); (more?.getClientRects().length ? more : $('menu-toggle')).focus(); } });
    document.addEventListener('click', event => { if (document.body.classList.contains('nav-open') && !event.target.closest('#sidebar, #menu-toggle, #nav-edge, [data-tab-more]')) setNav(false); });
  }

  // ---------- Dashboard (v2) ----------
  // One reporting month, four views. Figures come from m_dashboard_v2 (totals only) and, for staff,
  // m_dashboard_attention. Monthly business updates for a month are due on the 10th of the next month.
  const DASH_TABS = [['impact', 'Impact'], ['social', 'Digital & social'], ['learning', 'Learning & attendance'], ['reach', 'Who we reach'], ['attention', 'Needs attention']];
  const BANDS = [['declined', 'Declined more than 10%', '#e34948', 'ink'], ['flat', 'About the same (within 10%)', '#b8b6ae', 'ink'], ['grew', 'Grew 10–50%', '#5598e7', 'ink'], ['grew_big', 'Grew more than 50%', '#184f95', 'white']];
  const SERIES_COLORS = { sales: '#36742a', profit: '#2a78d6' };
  function monthValue(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`; }
  function monthLabel(value, month = 'long') { const date = new Date(`${String(value).slice(0, 10)}T00:00:00`); return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(locale(), { month, year: 'numeric' }); }
  function shortMonth(value) { const date = new Date(`${String(value).slice(0, 10)}T00:00:00`); return `${date.toLocaleDateString(locale(), { month: 'short' })} ’${String(date.getFullYear()).slice(2)}`; }
  function recentMonths(count = 12) { const now = new Date(); return Array.from({ length: count }, (_, i) => monthValue(new Date(now.getFullYear(), now.getMonth() - 1 - i, 1))); }
  function share(part, whole) { return whole ? Math.round(Number(part) / Number(whole) * 100) : null; }
  function signed(value, suffix = '%') { return value == null ? '—' : `${Number(value) > 0 ? '+' : ''}${Number(value)}${suffix}`; }
  function axisMoney(value, compact) { const n = Math.abs(value); const text = !compact ? n.toLocaleString(locale()) : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(n / 1e3)}K`; return `${value < 0 ? '−' : ''}RM ${text}`; }
  function niceStep(range, ticks = 4) { const raw = range / ticks; const power = 10 ** Math.floor(Math.log10(raw || 1)); return [1, 2, 2.5, 5, 10].map(m => m * power).find(step => step >= raw) || power * 10; }
  function tableView(caption, headers, rows) { return `<details class="table-view"><summary>View as table</summary><div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`; }

  // Ranked or ordered bars, one colour. Every category is shown (no silent top-10 cut).
  function barList(items, sort = 'count_desc') {
    const rows = items.map(v => [String(v.label), Number(v.count)]);
    if (sort === 'name') rows.sort((a, b) => a[0].localeCompare(b[0])); else if (sort === 'count_desc') rows.sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...rows.map(r => r[1])); const total = rows.reduce((sum, r) => sum + r[1], 0);
    return `<div class="bar-list">${rows.map(([label, value]) => `<div class="bar-row" tabindex="0" data-tip="${esc(`${label}: ${value} (${share(value, total)}%)`)}"><div class="bar-meta"><span>${esc(label)}</span><b>${value}</b></div><div class="bar-track"><i style="width:${Math.max(1, Math.round(value / max * 100))}%"></i></div></div>`).join('')}</div>`;
  }
  function progressList(items) {
    return `<div class="bar-list">${items.map(item => { const percent = share(item.value, item.total) ?? 0; return `<div class="bar-row" tabindex="0" data-tip="${esc(`${item.label}: ${item.value} of ${item.total} (${percent}%)`)}"><div class="bar-meta"><span>${esc(item.label)}</span><b>${percent}%</b></div><div class="bar-track"><i style="width:${Math.max(1, percent)}%"></i></div><small>${esc(item.note)}</small></div>`; }).join('')}</div>`;
  }

  // Growth bands: one whole split into parts (tall segmented bar, diverging colours validated for contrast).
  function bandBar(bands) {
    const total = BANDS.reduce((sum, [key]) => sum + Number(bands[key] || 0), 0);
    const blocks = BANDS.filter(([key]) => Number(bands[key])).map(([key, label, color, ink]) => { const n = Number(bands[key]); const part = Math.round(n / total * 100); return `<span class="band-block ink-${ink}" style="flex:${n};background:${color}" tabindex="0" data-tip="${esc(`${label}: ${n} participant${n === 1 ? '' : 's'} (${part}%)`)}">${part >= 9 ? `${part}%` : ''}</span>`; }).join('');
    const legend = BANDS.map(([, label, color]) => `<span><i style="background:${color}"></i>${esc(label)}</span>`).join('');
    return `<div class="band-bar" role="img" aria-label="${esc(BANDS.map(([key, label]) => `${label}: ${Number(bands[key] || 0)}`).join('; '))}">${blocks}</div><div class="chart-legend">${legend}</div>${tableView('Sales growth bands', ['Band', 'Participants', 'Share'], BANDS.map(([key, label]) => [label, Number(bands[key] || 0), `${share(bands[key] || 0, total) ?? 0}%`]))}`;
  }

  // Line chart: two series on one RM axis, crosshair tooltip, keyboard arrows, table view.
  function lineChart(id, points, series, format = {}) {
    const W = 640; const H = 240; const L = 72; const R = 16; const T = 14; const B = 30;
    const values = series.flatMap(s => points.map(p => p[s.key])).filter(v => v != null).map(Number);
    if (!values.length) return '';
    const step = niceStep(Math.max(...values, 0) - Math.min(...values, 0) || Math.abs(values[0]) || 1000);
    const yMin = Math.min(0, Math.floor(Math.min(...values) / step) * step); const yMax = Math.max(step, Math.ceil(Math.max(...values) / step) * step);
    const x = i => L + (points.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (points.length - 1)); const y = v => T + (yMax - v) / (yMax - yMin) * (H - T - B);
    const compact = Math.max(Math.abs(yMin), Math.abs(yMax)) >= 10000; const ticks = []; for (let v = yMin; v <= yMax + step / 2; v += step) ticks.push(v);
    const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? 'axis-line' : 'grid-line'}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" class="axis-text">${format.axis ? format.axis(v) : axisMoney(v, compact)}</text>`).join('');
    const xLabels = points.map((p, i) => (points.length <= 6 || i % 2 === (points.length - 1) % 2) ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="axis-text">${esc(shortMonth(p.month))}</text>` : '').join('');
    const paths = series.map(s => { let d = ''; let pen = false; points.forEach((p, i) => { if (p[s.key] == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(p[s.key])).toFixed(1)}`; pen = true; }); const last = points.map((p, i) => [p, i]).filter(([p]) => p[s.key] != null).pop(); return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${last ? `<circle cx="${x(last[1])}" cy="${y(Number(last[0][s.key]))}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"/>` : ''}`; }).join('');
    const show = format.value || money;
    state.charts[id] = { points, series, xs: points.map((_, i) => x(i)), y, top: T, bottom: H - B, width: W, show };
    const legend = series.map(s => `<span><b class="line-key" style="background:${s.color}"></b>${esc(s.label)}</span>`).join('');
    const summary = series.map(s => { const last = points.filter(p => p[s.key] != null).pop(); return last ? `${s.label} ${show(last[s.key])} in ${monthLabel(last.month)}` : ''; }).filter(Boolean).join('; ');
    return `${series.length > 1 ? `<div class="chart-legend">${legend}</div>` : ''}<div class="line-chart" data-line-chart="${id}" tabindex="0" role="img" aria-label="${esc(`Line chart. ${summary}. Use left and right arrow keys to read each month.`)}"><svg viewBox="0 0 ${W} ${H}">${grid}${xLabels}${paths}<g class="crosshair" hidden><line y1="${T}" y2="${H - B}"/>${series.map(s => `<circle r="4" fill="${s.color}" stroke="#fff" stroke-width="2" data-series="${s.key}"/>`).join('')}</g><rect class="hit-area" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg></div>${tableView('Monthly medians', ['Month', 'Participants reporting', ...series.map(s => s.label)], points.map(p => [monthLabel(p.month), p.reporters, ...series.map(s => p[s.key] == null ? '—' : show(p[s.key]))]))}`;
  }

  function chartTip() { let tip = $('chart-tip'); if (!tip) { tip = document.createElement('div'); tip.id = 'chart-tip'; tip.setAttribute('role', 'status'); tip.hidden = true; document.body.appendChild(tip); } return tip; }
  function showTip(lines, clientX, clientY) {
    const tip = chartTip(); tip.replaceChildren(...lines.map(([value, label, color]) => { const row = document.createElement('div'); if (color) { const key = document.createElement('i'); key.style.background = color; row.appendChild(key); } const strong = document.createElement('b'); strong.textContent = value; row.appendChild(strong); if (label) { const small = document.createElement('span'); small.textContent = label; row.appendChild(small); } return row; }));
    tip.hidden = false; const box = tip.getBoundingClientRect(); tip.style.left = `${Math.min(window.innerWidth - box.width - 8, clientX + 14)}px`; tip.style.top = `${Math.max(8, clientY - box.height - 12)}px`;
  }
  function hideTip() { const tip = $('chart-tip'); if (tip) tip.hidden = true; }
  function initCharts() {
    document.querySelectorAll('[data-line-chart]').forEach(chart => {
      const data = state.charts[chart.dataset.lineChart]; if (!data) return; const svg = chart.querySelector('svg'); const cross = chart.querySelector('.crosshair'); let index = data.points.length - 1;
      const show = (i, clientX, clientY) => {
        index = Math.max(0, Math.min(data.points.length - 1, i)); const point = data.points[index]; cross.hidden = false;
        cross.querySelector('line').setAttribute('x1', data.xs[index]); cross.querySelector('line').setAttribute('x2', data.xs[index]);
        cross.querySelectorAll('circle').forEach(dot => { const v = point[dot.dataset.series]; dot.style.display = v == null ? 'none' : ''; if (v != null) { dot.setAttribute('cx', data.xs[index]); dot.setAttribute('cy', data.y(Number(v))); } });
        const rect = svg.getBoundingClientRect(); const px = rect.left + data.xs[index] / data.width * rect.width;
        showTip([[monthLabel(point.month), `${point.reporters} reporting`], ...data.series.map(s => [point[s.key] == null ? 'Not shown' : data.show(point[s.key]), s.label, s.color])], clientX ?? px, clientY ?? rect.top + 20);
      };
      chart.addEventListener('pointermove', event => { const rect = svg.getBoundingClientRect(); const vx = (event.clientX - rect.left) / rect.width * data.width; let best = 0; data.xs.forEach((px, i) => { if (Math.abs(px - vx) < Math.abs(data.xs[best] - vx)) best = i; }); show(best, event.clientX, event.clientY); });
      chart.addEventListener('pointerleave', () => { cross.hidden = true; hideTip(); });
      chart.addEventListener('focus', () => show(index)); chart.addEventListener('blur', () => { cross.hidden = true; hideTip(); });
      chart.addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); show(index + (event.key === 'ArrowLeft' ? -1 : 1)); } });
    });
  }

  function meter(percent) { const tone = percent == null ? 'none' : percent >= 80 ? 'good' : percent >= 50 ? 'warning' : 'critical'; const label = { good: 'On track', warning: 'Follow up', critical: 'Low', none: 'No updates due' }[tone]; return `<div class="meter meter-${tone}"><i style="width:${percent ?? 0}%"></i></div><span class="status-label status-${tone}">${tone === 'good' ? icon('check') : tone === 'none' ? '' : '!'} ${label}</span>`; }
  const num = value => Number(value).toLocaleString(locale());
  function heroStat(label, value, note, aside = '') { return `<div class="hero-stat"><div><span class="label">${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>${aside}</div>`; }

  function dashboardFilters(programmes, cohorts, states) {
    const months = recentMonths(); const selected = state.filters.month || months[0];
    return `<div class="filters dashboard-filters"><label>Reporting month<select data-dashboard-filter="month">${months.map(m => opt(m, monthLabel(m), m === selected)).join('')}</select></label><label>Programme<select data-dashboard-filter="programme"><option value="">All programmes</option>${programmes.map(v => opt(v.id, v.name, state.filters.programme === v.id)).join('')}</select></label><label>Cohort<select data-dashboard-filter="cohort"><option value="">All cohorts</option>${cohorts.filter(v => !state.filters.programme || v.programme_id === state.filters.programme).map(v => opt(v.id, v.name, state.filters.cohort === v.id)).join('')}</select></label><label>State<select data-dashboard-filter="state"><option value="">All states</option>${states.map(v => opt(v, v, state.filters.state === v)).join('')}</select></label><button class="secondary btn-sm" id="reset-dashboard-filters">Reset filters</button></div>`;
  }

  function impactSection(d, staff) {
    const i = d.impact; const month = monthLabel(d.period.month); const reportPct = share(i.reported, i.expected);
    const growingPct = i.sales_growing == null ? null : share(i.sales_growing, i.sales_n);
    const hidden = `Hidden: fewer than ${d.min_group} participants`;
    const profitPct = i.profit_growing == null ? null : share(i.profit_growing, i.profit_n);
    const aside = i.profit_n ? `<div class="hero-aside"><span>Higher net profit than when they joined</span><b>${profitPct == null ? '—' : `${profitPct}%`}</b><small>${esc(profitPct == null ? hidden : `${i.profit_growing} of ${i.profit_n} participants`)}</small></div>` : '';
    const hero = heroStat('Participants with higher sales than when they joined', growingPct == null ? '—' : `${growingPct}%`, !i.sales_n ? 'Appears once participants submit monthly business updates' : i.sales_growing == null ? hidden : `${i.sales_growing} of ${i.sales_n} participants, latest update vs baseline`, aside);
    const jobs = i.jobs_latest == null || !i.jobs_n ? null : Number(i.jobs_latest) - Number(i.jobs_baseline);
    const customers = i.customers_latest == null || !i.customers_n ? null : Number(i.customers_latest) - Number(i.customers_first);
    const tiles = [
      `<div class="stat"><span class="label">Monthly updates received</span><strong>${i.expected ? `${i.reported} of ${i.expected}` : '—'}</strong>${meter(reportPct)}<small>${esc(`${month} updates, due ${dateLabel(d.period.due)}`)}</small></div>`,
      stat('Typical sales change', i.sales_median_change == null ? '—' : signed(i.sales_median_change), !i.sales_n ? 'No updates yet' : i.sales_median_change == null ? hidden : `Median vs baseline · ${plural(i.sales_n, 'participant')}`, i.sales_median_change == null ? '' : Number(i.sales_median_change) >= 0 ? 'positive-stat' : 'negative-stat'),
      stat('Average monthly net profit', i.latest_profit_avg == null ? '—' : money(i.latest_profit_avg), !i.profit_reporting ? 'No updates yet' : i.latest_profit_avg == null ? hidden : `Latest update · ${plural(i.profit_reporting, 'participant')}`),
      stat('Net profit change', i.profit_change_pct == null ? '—' : signed(i.profit_change_pct), i.profit_change_pct != null ? `Same ${plural(i.profit_n, 'participant')}: ${money(i.paired_baseline)} → ${money(i.paired_latest)}` : !i.profit_n ? 'Needs a baseline and an update' : i.paired_baseline == null ? hidden : 'Baseline average is RM 0', i.profit_change_pct == null ? '' : Number(i.profit_change_pct) >= 0 ? 'positive-stat' : 'negative-stat'),
      stat('Jobs created', jobs == null ? '—' : `${jobs > 0 ? '+' : ''}${num(jobs)}`, jobs == null ? (i.jobs_n ? hidden : 'Employees at baseline vs latest update') : `${num(i.jobs_baseline)} → ${num(i.jobs_latest)} employees · ${i.jobs_n} business${Number(i.jobs_n) === 1 ? '' : 'es'}`),
      stat('Customer growth', customers == null ? '—' : `${customers > 0 ? '+' : ''}${num(customers)}`, customers == null ? (i.customers_n ? hidden : 'Sign-up baseline vs latest update') : `${num(i.customers_first)} → ${num(i.customers_latest)} customers a month`)
    ].join('');
    const hasSeries = (i.series || []).some(p => p.median_sales != null || p.median_profit != null);
    const growthChart = hasSeries ? lineChart('growth', i.series, [{ key: 'median_sales', label: 'Median monthly sales', color: SERIES_COLORS.sales }, { key: 'median_profit', label: 'Median monthly net profit', color: SERIES_COLORS.profit }]) : empty('No monthly updates in this period', 'Sales and profit trends appear once participants submit monthly business updates.', 'reports');
    const baselineNote = i.baseline_median_sales != null ? `Baseline medians: sales ${money(i.baseline_median_sales)}, net profit ${money(i.baseline_median_profit ?? 0)}` : 'Medians of participants who reported each month';
    const bands = i.bands ? bandBar(i.bands) : empty(i.sales_n ? 'Hidden for small groups' : 'No growth data yet', i.sales_n ? `Shown when at least ${d.min_group} participants have a baseline and an update.` : 'Needs a baseline and at least one monthly update.', 'reports');
    const cohortRows = (d.cohorts || []).map(c => `<tr><td><strong>${esc(c.name)}</strong><small>${esc(c.programme || '')}</small></td><td>${c.participants}</td><td>${c.expected ? `${c.reported} of ${c.expected} (${share(c.reported, c.expected)}%)` : '—'}</td><td>${c.completion_pct == null ? '—' : `${c.completion_pct}%`}</td><td>${c.attendance_pct == null ? '—' : `${c.attendance_pct}%`}</td><td>${c.median_growth == null ? (c.growth_n ? 'Hidden' : '—') : signed(c.median_growth)}</td></tr>`).join('');
    const stories = (i.stories || []).map(s => `<figure class="story-card"><blockquote>${esc(s.text)}</blockquote><figcaption>${esc([staff ? s.business : null, s.sector, s.state, monthLabel(s.month)].filter(Boolean).join(' · '))}</figcaption></figure>`).join('');
    return `${hero}<div class="stats stats-6">${tiles}</div><div class="grid-2"><section class="card"><div class="card-head"><div><h2>Sales and net profit over time</h2><p>${esc(baselineNote)}</p></div></div>${growthChart}</section><section class="card"><div class="card-head"><div><h2>Sales growth since joining</h2><p>Latest update compared with each participant's baseline</p></div></div>${bands}</section></div><section class="card section-gap"><div class="card-head"><div><h2>Cohort comparison</h2><p>${esc(month)} updates · module completion and attendance to date</p></div></div>${cohortRows ? `<div class="table-wrap"><table><thead><tr><th>Cohort</th><th>Participants</th><th>Updates received</th><th>Module completion</th><th>Attendance</th><th>Typical sales growth</th></tr></thead><tbody>${cohortRows}</tbody></table></div>` : empty('No cohorts in this view', 'Adjust the filters.', 'people')}</section><section class="card"><div class="card-head"><div><h2>Impact stories</h2><p>Shared by participants who gave consent</p></div></div>${stories ? `<div class="story-grid">${stories}</div>` : empty('No stories shared yet', 'Participants can add a story with consent in their monthly update.', 'reports')}</section>`;
  }

  function learningSection(d, staff) {
    const l = d.learning; const participants = d.impact.participants;
    const tiles = [
      stat('Module completion', l.modules_assigned ? `${share(l.modules_completed, l.modules_assigned)}%` : '—', l.modules_assigned ? `${l.modules_completed} of ${l.modules_assigned} assigned modules finished` : 'No modules assigned yet', 'accent'),
      stat('Active learners', `${l.active_learners} of ${participants}`, `Opened or finished learning in ${monthLabel(d.period.month)}`),
      stat('Assessments passed', l.assessments_passed, 'Up to the end of the month'),
      stat('Attendance this month', Number(l.month_attendance_marked) ? `${share(l.month_attendance_present, l.month_attendance_marked)}%` : '—', Number(l.month_attendance_marked) ? `${l.month_attendance_present} present of ${l.month_attendance_marked} marked` : 'No classes marked this month'),
      stat('Attendance to date', Number(l.attendance_marked) ? `${share(l.attendance_present, l.attendance_marked)}%` : '—', `${l.attendance_present} present of ${l.attendance_marked} marked`),
      staff ? stat('Awaiting mentor grading', l.pending_grading ?? 0, 'Submitted assignments') : ''
    ].join('');
    const courses = (l.courses || []).map(c => ({ label: c.title, value: Number(c.finished), total: Number(c.participants), note: `${c.finished} of ${c.participants} participants finished every module` }));
    return `<div class="stats stats-6">${tiles}</div><section class="card"><div class="card-head"><div><h2>Course completion</h2><p>Participants who finished every module assigned to them</p></div></div>${courses.length ? progressList(courses) : empty('No courses assigned', 'Grant a course to a cohort from Courses & modules.', 'learning')}</section>`;
  }

  function reachSection(d) {
    const r = d.reach; const sort = state.filters.sort;
    const card = (title, note, items, order = sort) => `<section class="card"><div class="card-head"><div><h2>${esc(title)}</h2><p>${esc(note)}</p></div></div>${items.length ? barList(items, order) : empty('No profiles yet', 'Participant profiles will fill this view.', 'people')}</section>`;
    return `<div class="reach-head"><p><b>${d.impact.participants}</b> active participants in this view. Counts use the values participants gave in their business profile.</p><label class="inline-sort">Sort<select data-dashboard-filter="sort"><option value="count_desc" ${sort === 'count_desc' ? 'selected' : ''}>Highest count first</option><option value="name" ${sort === 'name' ? 'selected' : ''}>Alphabetical</option></select></label></div><div class="grid-equal">${card('State', 'Where participants run their business', r.by_state)}${card('Gender', 'Only supplied values are counted', r.by_gender)}${card('Age group', 'Age at onboarding', r.by_age, 'none')}${card('Business sector', 'As described by the participant', r.by_sector)}${card('Registration status', 'Business registration', r.by_registration)}</div>`;
  }

  // ---------- WhatsApp reminders (phase 3) ----------
  // The link opens WhatsApp with a ready message in the participant's chosen language, and the portal records who
  // sent it. It is offered to the participant's own mentor, and to admins only when nobody is assigned, so each
  // participant hears from one person.
  function waNumber(phone) {
    let digits = String(phone || '').replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2); else if (digits.startsWith('0')) digits = `60${digits.slice(1)}`;
    return digits.length >= 10 && digits.length <= 15 ? digits : null;
  }
  function reminderMessage(row, period, lang) {
    const loc = lang === 'ms' ? 'ms-MY' : 'en-MY'; const day = value => new Date(`${String(value).slice(0, 10)}T00:00:00`);
    const month = day(period.month).toLocaleDateString(loc, { month: 'long', year: 'numeric' }); const due = day(period.due).toLocaleDateString(loc, { day: 'numeric', month: 'long', year: 'numeric' });
    const first = String(row.full_name || '').trim().split(/\s+/)[0] || ''; const from = state.member.display_name; const url = redirectUrl(); const late = Boolean(period.due_passed);
    if (lang === 'ms') {
      const what = row.missing_report && row.social_missing ? `kemas kini perniagaan dan angka media sosial bulan ${month}` : row.missing_report ? `kemas kini perniagaan bulan ${month}` : `angka media sosial bulan ${month}`;
      return `Salam ${first}, saya ${from} dari eKelas Usahawan. Peringatan mesra: ${what} anda ${late ? `sepatutnya dihantar pada ${due}. Sila isikan secepat mungkin` : `perlu dihantar selewat-lewatnya ${due}. Anda boleh mengisinya`} di bahagian "Perniagaan saya" dalam portal: ${url}\nAnggaran kasar pun sudah memadai. Terima kasih!`;
    }
    const many = Boolean(row.social_missing);
    const what = row.missing_report && row.social_missing ? `${month} business update and social media figures` : row.missing_report ? `${month} business update` : `${month} social media figures`;
    return `Hi ${first}, this is ${from} from eKelas Usahawan. A friendly reminder that your ${what} ${late ? `${many ? 'were' : 'was'} due on ${due}. Please add ${many ? 'them' : 'it'} when you can` : `${many ? 'are' : 'is'} due by ${due}. You can add ${many ? 'them' : 'it'}`} under "My business" in the portal: ${url}\nRough figures are fine. Thank you!`;
  }
  function reminderCell(row, period, isAdmin, status) {
    if (!row.missing_report && !row.social_missing) return '<span class="muted">—</span>';
    const sent = status?.reminded_at ? `<small class="reminded">${tx(status.reminded_by ? 'Reminded {when} by {name}' : 'Reminded {when}', { when: dateTimeLabel(status.reminded_at), name: status.reminded_by })}</small>` : '';
    if (isAdmin && row.mentor_name) return sent || `<small class="muted">${tx('Their mentor sends reminders')}</small>`;
    const number = waNumber(row.phone);
    if (!number) return `${sent}<small class="muted">${tx('No valid phone number')}</small>`;
    const href = `https://wa.me/${number}?text=${encodeURIComponent(reminderMessage(row, period, status?.language || 'en'))}`;
    return `<a class="secondary btn-sm wa-btn" href="${esc(href)}" target="_blank" rel="noopener" data-log-reminder="${esc(row.participant_id)}" data-month="${esc(String(period.month).slice(0, 10))}">${icon('social')}${tx('Remind on WhatsApp')}</a>${sent}`;
  }
  function logReminder(link) {
    rpc('m_log_reminder', { target_participant: link.dataset.logReminder, target_month: link.dataset.month })
      .then(() => { link.parentElement.querySelector('.reminded')?.remove(); link.insertAdjacentHTML('afterend', `<small class="reminded">${tx('Reminded just now')}</small>`); })
      .catch(error => { console.error(error); toast(t('WhatsApp opened, but the reminder could not be recorded.')); });
  }

  function attentionSection(d, rows, isAdmin, reminders = []) {
    const month = monthLabel(d.period.month); const overdue = d.period.due_passed;
    const flags = [['missing_report', overdue ? `${month} update overdue` : `${month} update due ${dateLabel(d.period.due)}`, overdue ? 'critical' : 'warning', 'clock'], ['profit_falling', 'Profit fell two months in a row', 'serious', 'reports'], ['learning_inactive', 'No learning for 14 days', 'warning', 'learning'], ['low_attendance', 'Attendance below 50%', 'serious', 'attendance'], ['profile_incomplete', 'Business profile not finished', 'neutral', 'people'], ['social_missing', `${month} social media update missing`, 'warning', 'social'], ['social_queried', 'Social media figures queried', 'serious', 'social']];
    const counts = flags.map(([key, label, tone, ico]) => { const n = rows.filter(r => r[key]).length; return n ? `<span class="flag flag-${tone}">${icon(ico)}${esc(label)} <b>${n}</b></span>` : ''; }).join('');
    const statusMap = new Map((reminders || []).map(r => [r.participant_id, r]));
    const table = rows.map(r => `<tr><td><strong>${esc(r.full_name)}</strong><small>${esc(r.business_name || 'Business not set')}</small></td><td>${esc(r.cohort_name || '—')}</td>${isAdmin ? `<td>${esc(r.mentor_name || 'Unassigned')}</td>` : ''}<td><div class="flag-list">${flags.filter(([key]) => r[key]).map(([, label, tone, ico]) => `<span class="flag flag-${tone}">${icon(ico)}${esc(label)}</span>`).join('')}</div></td><td>${r.last_report_month ? esc(monthLabel(r.last_report_month)) : 'None yet'}</td><td class="reminder-cell">${reminderCell(r, d.period, isAdmin, statusMap.get(r.participant_id))}</td><td><button class="secondary btn-sm" data-open-participant="${r.participant_id}" data-from-dashboard>View profile</button></td></tr>`).join('');
    const intro = isAdmin ? 'Each participant’s mentor sends their reminders. You can remind participants who have no mentor.' : 'Remind on WhatsApp opens a ready-made message in the participant’s chosen language.';
    return `<p class="attention-intro">${isAdmin ? 'Participants' : 'Your mentees'} who may need a check-in for ${esc(month)}. Monthly updates are due on the 10th of the following month. ${esc(intro)}</p>${counts ? `<div class="flag-list summary">${counts}</div>` : ''}<section class="card">${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Participant</th><th>Cohort</th>${isAdmin ? '<th>Mentor</th>' : ''}<th>Why</th><th>Last update</th><th>Reminder</th><th></th></tr></thead><tbody>${table}</tbody></table></div>` : empty('Nobody needs attention', 'Everyone in this view is up to date.', 'people')}</section>`;
  }

  async function overview() {
    const role = state.member.role; const staff = role !== 'stakeholder'; const isAdmin = role === 'admin';
    const month = state.filters.month || recentMonths()[0];
    const filterArgs = { target_programme: state.filters.programme || null, target_cohort: state.filters.cohort || null, target_state: state.filters.state || null, target_month: month };
    const [d, cohorts, programmes, attention, social, reminders] = await Promise.all([
      rpc('m_dashboard_v2', { target_programme: state.filters.programme || null, target_cohort: state.filters.cohort || null, target_state: state.filters.state || null, target_month: month }),
      rows('m_cohorts', 'id,programme_id,name,state', q => q.order('name')), rows('m_programmes', 'id,name', q => q.order('name')),
      staff ? rpc('m_dashboard_attention', { target_programme: state.filters.programme || null, target_cohort: state.filters.cohort || null, target_month: month }) : Promise.resolve([]),
      rpc('m_dashboard_social', filterArgs),
      staff ? rpc('m_reminder_status', { target_month: month }).catch(error => { console.warn('Reminder status is unavailable until migration 011 is run.', error); return []; }) : Promise.resolve([])
    ]);
    const tabs = DASH_TABS.filter(([id]) => staff || id !== 'attention'); if (!tabs.some(([id]) => id === state.dashTab)) state.dashTab = 'impact';
    const attentionRows = attention || [];
    const scope = [state.filters.programme ? programmes.find(v => v.id === state.filters.programme)?.name : 'All programmes', state.filters.cohort ? cohorts.find(v => v.id === state.filters.cohort)?.name : 'All cohorts', state.filters.state || 'All states'].filter(Boolean).join(' · ');
    const sections = { impact: () => impactSection(d, staff), social: () => socialSection(social), learning: () => learningSection(d, staff), reach: () => reachSection(d), attention: () => attentionSection(d, attentionRows, isAdmin, reminders) };
    const tabBar = `<div class="dash-tabs" role="tablist" aria-label="Dashboard views">${tabs.map(([id, label]) => `<button role="tab" id="dash-tab-${id}" aria-controls="dash-panel-${id}" aria-selected="${state.dashTab === id}" class="${state.dashTab === id ? 'active' : ''}" data-dash-tab="${id}">${esc(label)}${id === 'attention' && attentionRows.length ? ` <span class="tab-count">${attentionRows.length}</span>` : ''}</button>`).join('')}</div>`;
    const panels = tabs.map(([id]) => `<div class="dash-panel" role="tabpanel" id="dash-panel-${id}" aria-labelledby="dash-tab-${id}" ${state.dashTab === id ? '' : 'hidden'}>${sections[id]()}</div>`).join('');
    return `${head(role === 'mentor' ? 'Mentor overview' : 'Programme overview', role === 'mentor' ? 'Business growth, learning and follow-ups for your mentees.' : 'Business growth, learning and reach across the programme.', `${role.toUpperCase()} WORKSPACE`)}${dashboardFilters(programmes, cohorts, d.states || [])}<p class="period-line">Showing <b>${esc(monthLabel(d.period.month))}</b> · updates due ${esc(dateLabel(d.period.due))} · ${esc(scope)}</p>${tabBar}${panels}`;
  }

  // ---------- Phase 2: approximate baselines, monthly updates and social media ----------
  // Baselines are captured at first sign-up and may be rough estimates. Participants, or their mentor/admin
  // on their behalf, enter figures; the database records who entered them (migration 010).
  const PLATFORMS = [
    ['tiktok', 'TikTok', 'In TikTok: Profile → menu → TikTok Studio (or Creator tools) → Analytics. Menu names can differ slightly.'],
    ['instagram', 'Instagram', 'In Instagram: Profile → Professional dashboard → Insights. Insights need a free Professional (Business or Creator) account.'],
    ['facebook', 'Facebook', 'In Facebook: your business Page → Meta Business Suite → Insights. A personal profile has no insights.']
  ];
  const CHANNELS = ['WhatsApp', 'Facebook', 'Instagram', 'TikTok / TikTok Shop', 'Shopee', 'Lazada', 'Food delivery apps (Grab, Foodpanda)', 'Own shop or stall', 'Bazaar, market or events', 'Other'];
  const STATES = ['Johor', 'Kedah', 'Kelantan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Perak', 'Perlis', 'Pulau Pinang', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu', 'W.P. Kuala Lumpur', 'W.P. Labuan', 'W.P. Putrajaya'];
  const platformLabel = id => (PLATFORMS.find(p => p[0] === id) || [id, id])[1];
  function previousMonthInput() { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  // Engagement rate by reach: engagements ÷ views (or reach) for the month.
  function engagementRate(s) { return s.views > 0 && s.engagements != null ? `${(Number(s.engagements) / Number(s.views) * 100).toFixed(1)}%` : '—'; }

  // Screenshots are shrunk in the browser (about 100–200 KB) before upload so storage stays small.
  async function shrinkImage(file) {
    if (!file || !/^image\//.test(file.type)) throw new Error('Choose a screenshot image (JPG, PNG or WebP).');
    if (file.size > 15 * 1048576) throw new Error('That image is too large. Use a normal phone screenshot.');
    // Decode with an <img> (widely supported; createImageBitmap is unreliable on some phones).
    const url = URL.createObjectURL(file);
    const source = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('This image could not be read. Try a different screenshot.')); img.src = url; }).finally(() => setTimeout(() => URL.revokeObjectURL(url), 0));
    const scale = Math.min(1, 900 / source.naturalWidth, 1600 / source.naturalHeight);
    const canvas = document.createElement('canvas'); canvas.width = Math.round(source.naturalWidth * scale); canvas.height = Math.round(source.naturalHeight * scale);
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    let blob = await encode('image/webp', 0.72); if (!blob || blob.type !== 'image/webp') blob = await encode('image/jpeg', 0.75);
    if (blob && blob.size > 900000) blob = await encode(blob.type, 0.5);
    if (!blob) throw new Error('The screenshot could not be prepared. Try again.');
    return blob;
  }
  async function uploadEvidence(participantId, platform, month, file) {
    const blob = await shrinkImage(file); const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${participantId}/${month.slice(0, 7)}-${platform}-${Date.now()}.${ext}`;
    const { error } = await state.client.storage.from('m-social-evidence').upload(path, blob, { contentType: blob.type, upsert: false });
    if (error) throw error; return path;
  }

  function checkboxGroup(name, options, selected) { const chosen = new Set(selected || []); return `<div class="checkbox-group">${options.map(o => `<label><input type="checkbox" name="${name}" value="${esc(o)}" ${chosen.has(o) ? 'checked' : ''}><span>${tx(o)}</span></label>`).join('')}</div>`; }
  function stateSelect(value) { const options = value && !STATES.includes(value) ? [value, ...STATES] : STATES; return `<select name="state" required><option value="">${tx('Select state')}</option>${options.map(v => opt(v, v, v === value)).join('')}</select>`; }

  // Social media block, used at sign-up (baseline) and in the monthly update.
  function socialFieldset(existing = {}, { monthly = false, consent = false } = {}) {
    const blocks = PLATFORMS.map(([id, label, hint]) => {
      const e = existing[id]; const on = Boolean(e); const vars = { platform: label };
      return `<div class="platform-block"><label class="checkbox-field platform-toggle"><input type="checkbox" name="use_${id}" value="true" data-use-platform="${id}" ${on ? 'checked' : ''}> ${tx('I use {platform} for my business', vars)}</label><div class="form-grid platform-fields" data-platform-fields="${id}" ${on ? '' : 'hidden'}><p class="help-text full">${tx(hint)}</p><label class="field full">${tx('{platform} account name or link', vars)}<input name="handle_${id}" value="${esc(e?.handle || '')}" placeholder="${tx('@yourbusiness or https://...')}"></label><label class="field">${tx('Followers now')}<input type="number" name="followers_${id}" min="0" value="${esc(e?.followers ?? '')}"></label><label class="field">${tx(monthly ? 'Posts this month' : 'Posts in that month')}<input type="number" name="posts_${id}" min="0" value="${esc(e?.posts_published ?? '')}" placeholder="${tx('About how many?')}"></label><label class="field">${tx(monthly ? 'Views or reach this month' : 'Views or reach in that month')}<input type="number" name="views_${id}" min="0" value="${esc(e?.views ?? '')}" placeholder="${tx('From insights')}"></label><label class="field">${tx(monthly ? 'Engagements this month' : 'Engagements in that month')}<input type="number" name="engagements_${id}" min="0" value="${esc(e?.engagements ?? '')}" placeholder="${tx('Likes, comments, shares, saves')}"></label>${monthly ? `<label class="field full">${tx('Links to posts about the programme (optional)')}<textarea name="links_${id}" rows="2" placeholder="${tx('One link per line')}"></textarea></label>` : ''}<label class="field full">${tx('Screenshot of your {platform} insights', vars)}<input type="file" name="shot_${id}" accept="image/*" data-has-shot="${e?.screenshot_path ? '1' : ''}"><small>${tx(e?.screenshot_path ? 'A screenshot is already saved. Add a new one only to replace it.' : 'Required. It is shrunk before upload and your mentor uses it to check the numbers.')}</small></label>${e?.status === 'queried' && e?.review_note ? `<p class="review-note full">${tx('Your mentor asked: {note}', { note: e.review_note })}</p>` : ''}</div></div>`;
    }).join('');
    return `<fieldset class="form-section social-section"><legend>${tx('Social media')}</legend><p class="help-text">${tx("Optional. If you use TikTok, Instagram or Facebook for your business, copy the numbers from the app's insights and add a screenshot. Rough numbers are fine; the screenshot lets your mentor check them.")}</p><label class="checkbox-field consent-field"><input type="checkbox" name="social_consent" value="true" ${consent ? 'checked' : ''}> ${tx('I agree that these social media figures and screenshots can be used for programme monitoring. Stakeholders only see totals, never names.')}</label>${blocks}</fieldset>`;
  }

  function baselineFields(profile, social = {}, { photo = false } = {}) {
    const consent = Object.values(social).some(Boolean);
    // Stored values stay in English (dashboards group by them); only the labels change language.
    const choose = (name, options, value, blank) => `<select name="${name}"><option value="">${tx(blank)}</option>${options.map(v => `<option value="${esc(v)}" ${value === v ? 'selected' : ''}>${tx(v)}</option>`).join('')}</select>`;
    return `<fieldset class="form-section"><legend>${tx('About the business')}</legend><div class="form-grid">${photo ? `<label class="field full">${tx('Profile photo')}<input type="file" name="avatar_file" accept="image/jpeg,image/png,image/webp"><small>${tx('Optional · JPG, PNG or WebP · maximum 3 MB')}</small></label>` : ''}<label class="field">${tx('Business name')}<input name="business_name" value="${esc(profile.business_name || '')}" required></label><label class="field">${tx('Business sector')}<input name="sector" value="${esc(profile.sector || '')}" required list="sector-options" placeholder="${tx('Food, fashion, services...')}"><datalist id="sector-options">${['Food & beverage', 'Fashion & clothing', 'Handicraft', 'Beauty & personal care', 'Retail', 'Services', 'Agriculture', 'Other'].map(v => `<option value="${esc(v)}">`).join('')}</datalist></label><label class="field full">${tx('What does the business do?')}<textarea name="business_description" required minlength="10" placeholder="${tx('What do you sell, and who buys from you?')}">${esc(profile.business_description || '')}</textarea></label><label class="field">${tx('Business start date')}<input type="date" name="business_started_on" value="${esc(profile.business_started_on || '')}"></label><label class="field">${tx('Registration status')}${choose('registration_status', ['Not registered', 'SSM registered', 'Other registration'], profile.registration_status, 'Select status')}</label><label class="field">${tx('Phone number')}<input type="tel" name="phone" inputmode="tel" autocomplete="tel" value="${esc(profile.phone || '')}" placeholder="${tx('For example 0123456789')}"><small>${tx('Your mentor may send reminders to this number on WhatsApp.')}</small></label><label class="field">${tx('State')}<span class="select-wrap">${stateSelect(profile.state)}</span></label><label class="field">${tx('Gender')}${choose('gender', ['Female', 'Male'], profile.gender, 'Prefer not to say')}</label><label class="field">${tx('Age')}<input type="number" name="age" min="15" max="100" value="${esc(profile.age ?? '')}"></label><label class="field full">${tx('Business goal')}<textarea name="goal" placeholder="${tx('What would you like to achieve through the programme?')}">${esc(profile.goal || '')}</textarea></label></div></fieldset>
<fieldset class="form-section"><legend>${tx('Before joining the programme')}</legend><p class="help-text">${tx('Rough estimates are fine. Think about the month just before joining. These numbers are the starting point for measuring your progress.')}</p><div class="form-grid" data-auto-profit><label class="field">${tx('Month before joining')}<input type="month" name="baseline_month" value="${esc(profile.baseline_month ? String(profile.baseline_month).slice(0, 7) : previousMonthInput())}" required></label><span></span><label class="field">${tx('About how much did you sell that month? (RM)')}<input type="number" name="baseline_sales" min="0" step="1" value="${esc(profile.baseline_sales ?? '')}" required></label><label class="field">${tx('About how much did running the business cost? (RM)')}<input type="number" name="baseline_costs" min="0" step="1" value="${esc(profile.baseline_operating_costs ?? '')}" required><small>${tx('Stock, ingredients, rent, transport, wages and so on.')}</small></label><label class="field">${tx('Net profit (RM)')}<input type="number" name="baseline_profit" step="1" value="${esc(profile.baseline_profit ?? '')}" data-profit><small>${tx('Worked out as sales minus costs. Change it if you know a better figure.')}</small></label><label class="field">${tx('Employees (0 if it is just you)')}<input type="number" name="employee_count" min="0" value="${esc(profile.employee_count ?? '')}" required></label><label class="field">${tx('About how many customers that month?')}<input type="number" name="baseline_customers" min="0" value="${esc(profile.baseline_customers ?? '')}"><small>${tx('Leave blank if you are not sure.')}</small></label><label class="field">${tx('About how much came from online or WhatsApp orders? (RM)')}<input type="number" name="baseline_online_sales" min="0" step="1" value="${esc(profile.baseline_online_sales ?? '')}"><small>${tx('Leave blank if you are not sure.')}</small></label><div class="field full"><span>${tx('Where do you sell? Tick all that apply.')}</span>${checkboxGroup('channels', CHANNELS, profile.baseline_channels)}</div></div></fieldset>${socialFieldset(social, { consent })}`;
  }

  function monthlyFields(profile, latest, accounts) {
    const existing = Object.fromEntries(accounts.map(a => [a.platform, { handle: a.handle }]));
    const consent = accounts.some(a => a.consent_confirmed);
    const channels = latest?.sales_channels?.length ? latest.sales_channels : profile?.baseline_channels || [];
    return `<fieldset class="form-section"><legend>${tx('Business this month')}</legend><p class="help-text">${tx("Rough figures are fine. Publishing a month again replaces that month's figures.")}</p><div class="form-grid" data-auto-profit><label class="field">${tx('Reporting month')}<input type="month" name="reporting_month" value="${previousMonthInput()}" required></label><span></span><label class="field">${tx('Sales this month (RM)')}<input type="number" name="sales" min="0" step="1" required></label><label class="field">${tx('Costs this month (RM)')}<input type="number" name="operating_costs" min="0" step="1" required></label><label class="field">${tx('Net profit (RM)')}<input type="number" name="net_profit" step="1" data-profit required><small>${tx('Worked out as sales minus costs. It may be negative.')}</small></label><label class="field">${tx('Customers this month')}<input type="number" name="customer_count" min="0" placeholder="${tx('About how many?')}"></label><label class="field">${tx('Employees this month')}<input type="number" name="employee_count" min="0" value="${esc(latest?.employee_count ?? profile?.employee_count ?? '')}"></label><label class="field">${tx('Online or WhatsApp orders (RM)')}<input type="number" name="online_sales" min="0" step="1" placeholder="${tx('Leave blank if not sure')}"></label><div class="field full"><span>${tx('Where did you sell this month?')}</span>${checkboxGroup('channels', CHANNELS, channels)}</div><label class="field full">${tx('Notes and business changes')}<textarea name="notes" placeholder="${tx('New products, challenges, milestones or changes')}"></textarea></label><label class="field full">${tx('Impact story (optional)')}<textarea name="impact_story" placeholder="${tx('Share a success, learning or change resulting from the programme')}"></textarea></label><label class="field full checkbox-field"><input type="checkbox" name="story_consent" value="true"> ${tx('I consent to this impact story being used in approved programme reporting.')}</label></div></fieldset>${socialFieldset(existing, { monthly: true, consent })}`;
  }

  // Reads the social media block; validates before anything is saved.
  function collectSocial(form) {
    const formData = new FormData(form); const entries = [];
    for (const [id, label] of PLATFORMS) {
      if (!formData.has(`use_${id}`)) continue;
      const value = key => String(formData.get(`${key}_${id}`) ?? '').trim();
      const handle = value('handle'); const followers = value('followers');
      if (handle.length < 2) throw new Error(t('Add the {platform} account name or link.', { platform: label }));
      if (followers === '' || Number(followers) < 0) throw new Error(t('Add the {platform} follower count.', { platform: label }));
      const file = form.querySelector(`[name=shot_${id}]`)?.files?.[0] || null;
      entries.push({ platform: id, label, handle, followers, posts: value('posts'), views: value('views'), engagements: value('engagements'), post_links: value('links').split(/\s+/).filter(v => /^https?:\/\//i.test(v)).slice(0, 10), file, hasShot: form.querySelector(`[name=shot_${id}]`)?.dataset.hasShot === '1' });
    }
    if (entries.length && !formData.has('social_consent')) throw new Error(t('Tick the social media consent box, or untick the platforms.'));
    const missing = entries.find(e => !e.file && !e.hasShot); if (missing) throw new Error(t('Add a screenshot of the {platform} insights.', { platform: missing.label }));
    return entries;
  }
  async function saveSocial(entries, participantId, month, isBaseline, target) {
    for (const entry of entries) {
      const path = entry.file ? await uploadEvidence(participantId, entry.platform, month, entry.file) : null;
      await rpc('m_save_social_snapshot', { target_participant: target, details: { platform: entry.platform, handle: entry.handle, profile_url: /^https?:\/\//i.test(entry.handle) ? entry.handle : null, consent: true, reporting_month: month, followers: entry.followers, posts: entry.posts, views: entry.views, engagements: entry.engagements, post_links: entry.post_links, screenshot_path: path, is_baseline: isBaseline } });
    }
  }
  async function submitBaseline(form, target = null) {
    const formData = new FormData(form); const get = key => String(formData.get(key) ?? '').trim();
    const participantId = target || state.participantId; const social = collectSocial(form); const month = `${get('baseline_month')}-01`;
    if (get('baseline_online_sales') && Number(get('baseline_online_sales')) > Number(get('baseline_sales'))) throw new Error(t('Online sales cannot be more than total sales.'));
    let avatarPath = null; const avatar = form.querySelector('[name=avatar_file]')?.files?.[0];
    if (avatar) { if (avatar.size > 3145728) throw new Error(t('Profile photo must be smaller than 3 MB.')); avatarPath = `${state.session.user.id}/${Date.now()}-${avatar.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`; const { error } = await state.client.storage.from('m-participant-avatars').upload(avatarPath, avatar, { upsert: true, contentType: avatar.type }); if (error) throw error; }
    await rpc('m_save_business_profile_v2', { target_participant: target, details: { business_name: get('business_name'), business_description: get('business_description'), sector: get('sector'), phone: get('phone'), state: get('state'), gender: get('gender'), age: get('age'), goal: get('goal'), baseline_month: month, baseline_sales: get('baseline_sales'), baseline_costs: get('baseline_costs'), baseline_profit: get('baseline_profit'), employee_count: get('employee_count'), baseline_customers: get('baseline_customers'), baseline_online_sales: get('baseline_online_sales'), baseline_channels: formData.getAll('channels'), business_started_on: get('business_started_on'), registration_status: get('registration_status'), avatar_path: avatarPath } });
    await saveSocial(social, participantId, month, true, target);
  }
  async function submitMonthly(form, target = null) {
    const formData = new FormData(form); const get = key => String(formData.get(key) ?? '').trim();
    const participantId = target || state.participantId; const social = collectSocial(form); const month = `${get('reporting_month')}-01`;
    if (get('online_sales') && Number(get('online_sales')) > Number(get('sales'))) throw new Error(t('Online sales cannot be more than total sales.'));
    const { error } = await state.client.from('m_business_checkins').upsert({ participant_id: participantId, reporting_month: month, sales: Number(get('sales')), operating_costs: Number(get('operating_costs')), net_profit: Number(get('net_profit')), customer_count: get('customer_count') ? Number(get('customer_count')) : null, employee_count: get('employee_count') ? Number(get('employee_count')) : null, online_sales: get('online_sales') ? Number(get('online_sales')) : null, sales_channels: formData.getAll('channels'), notes: get('notes') || null, impact_story: get('impact_story') || null, story_consent: formData.has('story_consent') }, { onConflict: 'participant_id,reporting_month' });
    if (error) throw error;
    await saveSocial(social, participantId, month, false, target);
  }

  async function socialData(participantId) {
    const accounts = await rows('m_social_accounts', 'id,platform,handle,profile_url,consent_confirmed,baseline_month', q => q.eq('participant_id', participantId).eq('active', true));
    const snapshots = accounts.length ? await rows('m_social_snapshots', 'id,account_id,reporting_month,followers,posts_published,views,engagements,status,review_note,is_baseline,screenshot_path', q => q.in('account_id', accounts.map(a => a.id)).order('reporting_month', { ascending: false })) : [];
    return { accounts, snapshots };
  }
  function socialHistory({ accounts, snapshots }) {
    if (!snapshots.length) return empty(t('No social media updates yet'), t('Social media figures appear here after the sign-up baseline or a monthly update.'), 'social');
    const byId = new Map(accounts.map(a => [a.id, a])); const status = { submitted: ['Waiting for mentor check', 'amber'], verified: ['Verified', ''], queried: ['Queried', 'red'] };
    return `<div class="table-wrap"><table><thead><tr><th>${tx('Month')}</th><th>${tx('Platform')}</th><th>${tx('Followers')}</th><th>${tx('Views or reach')}</th><th>${tx('Engagements')}</th><th>${tx('Engagement rate')}</th><th>${tx('Status')}</th></tr></thead><tbody>${snapshots.map(s => { const [label, tone] = status[s.status] || status.submitted; return `<tr><td>${esc(monthLabel(s.reporting_month))}${s.is_baseline ? ` <span class="pill blue">${tx('Baseline')}</span>` : ''}</td><td>${esc(platformLabel(byId.get(s.account_id)?.platform))}</td><td>${s.followers == null ? '—' : num(s.followers)}</td><td>${s.views == null ? '—' : num(s.views)}</td><td>${s.engagements == null ? '—' : num(s.engagements)}</td><td>${engagementRate(s)}</td><td><span class="pill ${tone}">${tx(label)}</span>${s.review_note ? `<small>${esc(s.review_note)}</small>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
  }
  function baselineSocial({ accounts, snapshots }) {
    return Object.fromEntries(accounts.map(a => { const base = snapshots.find(s => s.account_id === a.id && s.is_baseline) || snapshots.filter(s => s.account_id === a.id).pop(); return [a.platform, { handle: a.handle, ...(base || {}) }]; }));
  }

  // Mentor/admin page: check each month's social media figures against the screenshot.
  async function socialChecks() {
    const months = recentMonths(); const month = state.socialMonth || months[0]; const isAdmin = state.member.role === 'admin';
    const snaps = await rows('m_social_snapshots', 'id,account_id,reporting_month,followers,posts_published,views,engagements,post_links,screenshot_path,screenshot_deleted_at,status,review_note,is_baseline,source', q => q.eq('reporting_month', month));
    const accountIds = [...new Set(snaps.map(s => s.account_id))];
    const [accounts, previous] = accountIds.length ? await Promise.all([rows('m_social_accounts', 'id,participant_id,platform,handle,profile_url', q => q.in('id', accountIds)), rows('m_social_snapshots', 'account_id,reporting_month,followers,engagements', q => q.in('account_id', accountIds).lt('reporting_month', month).order('reporting_month', { ascending: false }))]) : [[], []];
    const people = accounts.length ? await rows('m_participants', 'id,full_name,business_name', q => q.in('id', [...new Set(accounts.map(a => a.participant_id))])) : [];
    const paths = snaps.map(s => s.screenshot_path).filter(Boolean); const urls = new Map();
    if (paths.length) { const { data } = await state.client.storage.from('m-social-evidence').createSignedUrls(paths, 3600); (data || []).forEach(v => { if (v.signedUrl) urls.set(v.path, v.signedUrl); }); }
    const expired = isAdmin ? await rpc('m_expired_social_screenshots', {}).catch(() => []) : [];
    const accountMap = new Map(accounts.map(a => [a.id, a])); const personMap = new Map(people.map(p => [p.id, p]));
    const prior = new Map(); previous.forEach(p => { const current = prior.get(p.account_id); if (!current || String(p.reporting_month) > String(current.reporting_month)) prior.set(p.account_id, p); });
    const unusual = s => { const p = prior.get(s.account_id); if (!p || !p.followers || s.followers == null) return false; const change = (s.followers - p.followers) / p.followers; return change >= 0.5 || change <= -0.2; };
    const order = { submitted: 0, queried: 1, verified: 2 };
    snaps.sort((a, b) => (order[a.status] - order[b.status]) || (unusual(b) - unusual(a)));
    const counts = ['submitted', 'verified', 'queried'].map(k => snaps.filter(s => s.status === k).length);
    const cards = snaps.map(s => {
      const account = accountMap.get(s.account_id) || {}; const person = personMap.get(account.participant_id) || {}; const p = prior.get(s.account_id); const url = urls.get(s.screenshot_path);
      const delta = (now, before) => before == null || now == null ? '' : `<small>${now - before >= 0 ? '+' : ''}${num(now - before)} vs ${esc(shortMonth(p.reporting_month))}</small>`;
      const label = { submitted: ['To check', 'amber'], verified: ['Verified', ''], queried: ['Queried', 'red'] }[s.status];
      return `<article class="check-card"><div class="check-shot">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="${esc(platformLabel(account.platform))} insights screenshot"></a>` : `<span>${s.screenshot_deleted_at ? 'Screenshot cleared after 90 days' : 'No screenshot'}</span>`}</div><div class="check-body"><div class="check-head"><div><strong>${esc(person.full_name || 'Participant')}</strong><small>${esc([person.business_name, platformLabel(account.platform), account.handle].filter(Boolean).join(' · '))}</small></div><span class="pill ${label[1]}">${label[0]}</span></div><div class="flag-list">${s.is_baseline ? '<span class="flag flag-neutral">Sign-up baseline</span>' : ''}${unusual(s) ? `<span class="flag flag-warning">! Big change since ${esc(shortMonth(p.reporting_month))}</span>` : ''}${s.source !== 'participant' ? `<span class="flag flag-neutral">Entered by ${esc(s.source)}</span>` : ''}</div><dl class="check-figures"><div><dt>Followers</dt><dd>${s.followers == null ? '—' : num(s.followers)} ${delta(s.followers, p?.followers)}</dd></div><div><dt>Posts</dt><dd>${s.posts_published ?? '—'}</dd></div><div><dt>Views or reach</dt><dd>${s.views == null ? '—' : num(s.views)}</dd></div><div><dt>Engagements</dt><dd>${s.engagements == null ? '—' : num(s.engagements)} ${delta(s.engagements, p?.engagements)}</dd></div><div><dt>Engagement rate</dt><dd>${engagementRate(s)}</dd></div></dl>${(s.post_links || []).length ? `<ul class="link-list">${s.post_links.map(link => `<li><a href="${esc(safeUrl(link))}" target="_blank" rel="noopener">${esc(hostLabel(link))} post ↗</a></li>`).join('')}</ul>` : ''}${s.review_note ? `<p class="review-note">Query: ${esc(s.review_note)}</p>` : ''}<div class="check-actions">${s.status !== 'verified' ? `<button class="primary btn-sm" data-verify-snapshot="${s.id}">Verify</button>` : ''}<details class="query-box"><summary>Query</summary><form class="query-form" data-snapshot="${s.id}"><label class="field">What should they check?<textarea name="note" required minlength="3" placeholder="For example: the screenshot shows 1,240 followers, not 2,140."></textarea></label><div class="form-error" role="alert" hidden></div><button class="secondary btn-sm" type="submit">Send query</button></form></details></div></div></article>`;
    }).join('');
    const cleanup = isAdmin && expired.length ? `<button class="secondary" data-clear-screenshots>Clear ${expired.length} screenshot${expired.length === 1 ? '' : 's'} verified over 90 days ago</button>` : '';
    return `${head('Social media checks', 'Compare each monthly social media update with its screenshot, then verify it or send a query.', 'MONITORING', cleanup)}<div class="filters"><label>Month<select data-social-month>${months.map(m => opt(m, monthLabel(m), m === month)).join('')}</select></label><span class="filter-summary">${counts[0]} to check · ${counts[1]} verified · ${counts[2]} queried</span></div>${cards ? `<div class="check-list">${cards}</div>` : `<section class="card">${empty('No social media updates for this month', 'Updates appear here when participants (or mentors on their behalf) submit them.', 'social')}</section>`}`;
  }

  async function clearOldScreenshots() {
    const expired = await rpc('m_expired_social_screenshots', {}); if (!expired?.length) { toast('No screenshots are due for clearing.'); return; }
    if (!window.confirm(`Delete ${expired.length} screenshot${expired.length === 1 ? '' : 's'} verified more than 90 days ago? The numbers are kept.`)) return;
    const paths = expired.map(v => v.screenshot_path);
    for (let i = 0; i < paths.length; i += 100) { const { error } = await state.client.storage.from('m-social-evidence').remove(paths.slice(i, i + 100)); if (error) throw error; }
    const cleared = await rpc('m_mark_screenshots_deleted', { target_snapshots: expired.map(v => v.snapshot_id) });
    toast(`Cleared ${cleared} screenshot${cleared === 1 ? '' : 's'}. The numbers are kept.`);
  }

  // Dashboard tab: social media and online sales.
  function socialSection(s) {
    const hidden = `Hidden: fewer than ${s.min_group} participants`; const online = s.online || {};
    const onlineValue = online.baseline_median == null && online.latest_median == null ? '—' : `${online.baseline_median ?? '—'}% → ${online.latest_median ?? '—'}%`;
    const tiles = [
      stat('Using social media for business', `${s.on_social} of ${s.participants}`, `${share(s.on_social, s.participants) ?? 0}% on TikTok, Instagram or Facebook`, 'accent'),
      stat('Typical follower growth', s.median_growth == null ? '—' : signed(s.median_growth), s.growth_n ? (s.median_growth == null ? hidden : `Median since sign-up · ${plural(s.growth_n, 'account')}`) : 'Needs a sign-up baseline and a later update', s.median_growth == null ? '' : Number(s.median_growth) >= 0 ? 'positive-stat' : 'negative-stat'),
      stat('Engagements this month', s.month_engagements == null ? '—' : num(s.month_engagements), s.month_engagements == null && s.reported ? hidden : `${num(s.month_posts ?? 0)} posts · likes, comments, shares and saves`),
      stat('Typical engagement rate', s.month_rate == null ? '—' : `${s.month_rate}%`, 'Median of engagements ÷ views or reach'),
      stat('Social updates received', s.on_social ? `${s.reported} of ${s.on_social}` : '—', `${s.verified} verified · ${s.queried} queried`),
      stat('Share of sales made online', onlineValue, online.baseline_n || online.latest_n ? 'Median, sign-up baseline → latest update' : 'Needs online sales figures')
    ].join('');
    const hasSeries = (s.series || []).some(p => p.engagements != null);
    const chart = hasSeries ? lineChart('engagements', s.series, [{ key: 'engagements', label: 'Engagements', color: SERIES_COLORS.sales }], { axis: v => num(v), value: v => num(v) }) : empty('No social media updates yet', 'Engagement trends appear once participants submit monthly social media updates.', 'social');
    const platformNotes = (s.platforms || []).map(p => `${p.label}: ${p.median_growth == null ? 'growth not available yet' : `typical follower growth ${signed(p.median_growth)}`}`).join(' · ');
    return `<div class="stats stats-6">${tiles}</div><div class="grid-2"><section class="card"><div class="card-head"><div><h2>Engagements per month</h2><p>All platforms combined, from monthly social media updates</p></div></div>${chart}</section><section class="card"><div class="card-head"><div><h2>Platforms</h2><p>Business accounts recorded</p></div></div>${(s.platforms || []).length ? `${barList(s.platforms, 'count_desc')}<p class="help-text">${esc(platformNotes)}</p>` : empty('No accounts yet', 'Participants add accounts at sign-up or in a monthly update.', 'social')}</section></div><section class="card"><div class="card-head"><div><h2>Where participants sell</h2><p>Sales channels from the latest update, or the sign-up baseline</p></div></div>${(s.channels || []).length ? barList(s.channels, 'count_desc') : empty('No sales channels yet', 'Participants tick their sales channels at sign-up and in monthly updates.', 'business')}</section>`;
  }

  // ---------- Deleting course content ----------
  // Deletes cascade to participant records (submissions, grades, progress, private notes), so the dialog lists exactly
  // what will be removed, offers hiding instead where that exists, and asks for the name before anything is lost.
  async function contentImpact(scope) {
    const ids = async (table, column, values) => values.length ? (await rows(table, 'id', q => q.in(column, values))).map(v => v.id) : [];
    const moduleIds = scope.course ? (await rows('m_modules', 'id', q => q.eq('course_id', scope.course))).map(v => v.id) : scope.module ? [scope.module] : [];
    const resourceIds = scope.resource ? [scope.resource] : await ids('m_module_resources', 'module_id', moduleIds);
    const assessmentIds = scope.assessment ? [scope.assessment] : await ids('m_assessments', 'module_id', moduleIds);
    const [questions, submissions, progress, cohorts] = await Promise.all([
      assessmentIds.length ? count('m_assessment_questions', q => q.in('assessment_id', assessmentIds)) : 0,
      assessmentIds.length ? rows('m_assessment_submissions', 'participant_id', q => q.in('assessment_id', assessmentIds)) : [],
      resourceIds.length ? rows('m_resource_progress', 'participant_id', q => q.in('resource_id', resourceIds)) : [],
      scope.course ? count('m_course_cohort_access', q => q.eq('course_id', scope.course)) : 0
    ]);
    return { modules: moduleIds.length, resources: resourceIds.length, assessments: assessmentIds.length, questions, submissions: submissions.length, progress: progress.length, cohorts, participants: new Set([...submissions, ...progress].map(v => v.participant_id)).size };
  }
  function impactLines(i, scope) {
    return [
      scope.course ? plural(i.modules, 'module') : null,
      !scope.assessment ? plural(i.resources, 'learning item') : null,
      !scope.resource ? `${plural(i.assessments, 'quiz or assignment', )}${i.questions ? ` with ${plural(i.questions, 'question')} and answer keys` : ''}` : null,
      i.submissions ? `${plural(i.submissions, 'participant submission')} and their grades` : null,
      i.progress ? `${plural(i.progress, 'record')} of participants completing items` : null,
      !scope.assessment ? "Participants' private notes on these items" : null,
      scope.course && i.cohorts ? `Access for ${plural(i.cohorts, 'cohort')}` : null
    ].filter(Boolean).map(line => line.replace('quiz or assignments', 'quizzes or assignments'));
  }
  function openDeleteDialog({ title, name, lines, participants, requireName, hideLabel, onHide, onDelete }) {
    $('delete-dialog')?.remove();
    const dialog = document.createElement('dialog'); dialog.id = 'delete-dialog';
    dialog.innerHTML = `<div class="modal-head"><div><h2>${esc(title)}</h2><p>This cannot be undone.</p></div><button class="close-btn" type="button" data-close-dialog aria-label="Close">×</button></div><div class="modal-body"><p>Deleting <b>${esc(name)}</b> permanently removes:</p><ul class="impact-list">${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>${participants ? `<div class="notice amber">${plural(participants, 'participant')} will lose work and progress recorded in this content. Their dashboard figures will change.</div>` : ''}${onHide ? `<p class="help-text">To keep participant records, choose <b>${esc(hideLabel)}</b> instead. You can undo that later.</p>` : ''}${requireName ? `<label class="field">Type the name to confirm: <b>${esc(name)}</b><input data-confirm-name autocomplete="off" spellcheck="false"></label>` : ''}<div class="form-error" role="alert" hidden></div><div class="form-actions"><button class="secondary" type="button" data-close-dialog>Cancel</button>${onHide ? `<button class="secondary" type="button" data-hide-instead>${esc(hideLabel)}</button>` : ''}<button class="danger" type="button" data-confirm-delete ${requireName ? 'disabled' : ''}>Delete permanently</button></div></div>`;
    document.body.appendChild(dialog);
    const input = dialog.querySelector('[data-confirm-name]'); const confirmButton = dialog.querySelector('[data-confirm-delete]');
    input?.addEventListener('input', () => { confirmButton.disabled = input.value.trim().toLowerCase() !== String(name).trim().toLowerCase(); });
    const run = async (action, button) => { button.disabled = true; setFormError(dialog, ''); try { await action(); dialog.close(); dialog.remove(); } catch (error) { console.error(error); setFormError(dialog, error.message || 'That did not work. Try again.'); button.disabled = false; } };
    confirmButton.addEventListener('click', () => run(onDelete, confirmButton));
    dialog.querySelector('[data-hide-instead]')?.addEventListener('click', event => run(onHide, event.currentTarget));
    dialog.showModal(); (input || dialog.querySelector('[data-close-dialog]')).focus();
  }
  async function confirmDeleteCourse(courseId) {
    const [course] = await rows('m_courses', 'id,title,active', q => q.eq('id', courseId)); if (!course) throw new Error('Course not found.');
    const impact = await contentImpact({ course: courseId });
    openDeleteDialog({ title: 'Delete course', name: course.title, lines: impactLines(impact, { course: true }), participants: impact.participants, requireName: true,
      hideLabel: 'Hide from participants', onHide: course.active ? async () => { await save(state.client.from('m_courses').update({ active: false }).eq('id', courseId), 'Course hidden from participants.'); await loadPage(); } : null,
      onDelete: async () => { const { error } = await state.client.from('m_courses').delete().eq('id', courseId); if (error) throw error; toast('Course deleted.'); state.courseId = null; state.assessmentId = null; await loadPage(); } });
  }
  async function confirmDeleteContent(kind, id, name) {
    const table = { module: 'm_modules', resource: 'm_module_resources', assessment: 'm_assessments' }[kind]; if (!table) return;
    const impact = await contentImpact({ [kind]: id });
    const [row] = kind === 'resource' ? [null] : await rows(table, 'id,published', q => q.eq('id', id));
    const canHide = Boolean(row?.published);
    openDeleteDialog({ title: `Delete ${kind === 'resource' ? 'learning item' : kind === 'assessment' ? 'quiz or assignment' : 'module'}`, name, lines: impactLines(impact, { [kind]: true }), participants: impact.participants, requireName: impact.participants > 0,
      hideLabel: 'Unpublish instead', onHide: canHide ? async () => { await save(state.client.from(table).update({ published: false }).eq('id', id), 'Unpublished. Participants no longer see it.'); await loadPage(); } : null,
      onDelete: async () => { const { error } = await state.client.from(table).delete().eq('id', id); if (error) throw error; toast('Deleted.'); if (kind === 'assessment' && state.assessmentId === id) state.assessmentId = null; await loadPage(); } });
  }

  function participantTable(participants, mentors, editable) {
    const mentorMap = new Map(mentors.map(v => [v.user_id, v.display_name]));
    return `<div class="table-wrap"><table><thead><tr><th>Participant</th><th>Business</th><th>Profile</th><th>Mentor</th><th></th></tr></thead><tbody>${participants.map(v => `<tr data-participant="${v.id}"><td><strong>${esc(v.full_name)}</strong><small>${esc(v.email || v.state || '—')}</small></td><td>${esc(v.business_name || 'Not completed')}</td><td><span class="pill ${v.onboarding_completed_at ? '' : 'amber'}">${v.onboarding_completed_at ? 'Complete' : 'Needs setup'}</span></td><td>${editable ? `<select class="inline-select" data-mentor><option value="">Unassigned</option>${mentors.map(m => opt(m.user_id, m.display_name, m.user_id === v.mentor_user_id)).join('')}</select>` : esc(mentorMap.get(v.mentor_user_id) || 'Assigned to you')}</td><td><div class="actions"><button class="secondary btn-sm" data-open-participant="${v.id}">View profile</button>${editable ? '<button class="secondary btn-sm" data-save-mentor>Save mentor</button>' : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
  }

  function staffTable(members) {
    const staff = members.filter(v => v.role !== 'participant');
    return `<div class="table-wrap"><table><thead><tr><th>Staff member</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${staff.map(v => `<tr data-membership="${v.user_id}"><td><strong>${esc(v.display_name)}</strong></td><td><select class="inline-select" data-role>${['admin', 'mentor', 'stakeholder'].map(role => opt(role, role, role === v.role)).join('')}</select></td><td><label class="switch-label"><input data-active type="checkbox" ${v.active ? 'checked' : ''}> ${v.active ? 'Active' : 'Inactive'}</label></td><td><button class="secondary btn-sm" data-save-member>Save changes</button></td></tr>`).join('')}</tbody></table></div>`;
  }

  async function people() {
    if (state.participantProfileId) return participantProfile(state.participantProfileId);
    const participants = await rows('m_participants', 'id,user_id,cohort_id,mentor_user_id,full_name,business_name,email,state,onboarding_completed_at,active', q => q.order('full_name'));
    if (state.member.role !== 'admin') return `${head('My mentees', 'Participant profiles, businesses and progress assigned to you.', 'MENTOR WORKSPACE')}<section class="card">${participants.length ? participantTable(participants, [], false) : empty('No mentees assigned', 'An administrator can assign participants to you.', 'people')}</section>`;
    if (state.cohortId) return cohortWorkspace();
    const [members, cohorts, programmes, codes, invites] = await Promise.all([rows('m_memberships', 'user_id,display_name,role,active', q => q.order('display_name')), rows('m_cohorts', 'id,programme_id,name,state,starts_on,ends_on,active', q => q.order('name')), rows('m_programmes', 'id,name,active', q => q.order('name')), rows('m_signup_codes', 'id,cohort_id,code_hint,expires_at,max_uses,used_count,active'), rows('m_staff_invites', 'id,email,display_name,role,code_hint,expires_at,accepted_at,created_at', q => q.order('created_at', { ascending: false }))]);
    const programmeMap = new Map(programmes.map(v => [v.id, v.name])); const mentorMap = new Map(members.filter(v => v.role === 'mentor').map(v => [v.user_id, v.display_name]));
    const query = state.peopleFilters.search.toLowerCase();
    let visibleCohorts = cohorts.filter(v => (!query || `${v.name} ${v.state || ''} ${programmeMap.get(v.programme_id) || ''}`.toLowerCase().includes(query)) && (!state.peopleFilters.programme || v.programme_id === state.peopleFilters.programme) && (!state.peopleFilters.state || v.state === state.peopleFilters.state));
    visibleCohorts.sort(state.peopleFilters.sort === 'participants' ? (a, b) => participants.filter(v => v.cohort_id === b.id).length - participants.filter(v => v.cohort_id === a.id).length : (a, b) => a.name.localeCompare(b.name));
    const states = [...new Set(cohorts.map(v => v.state).filter(Boolean))].sort();
    const actions = `<button class="secondary" data-open="programme-modal">New programme</button><button class="secondary" data-open="cohort-modal">New cohort</button><button class="primary" data-open="staff-invite-modal">${icon('plus')} Invite mentor</button>`;
    const cohortCards = visibleCohorts.map(cohort => { const people = participants.filter(v => v.cohort_id === cohort.id); const mentors = [...new Set(people.map(v => v.mentor_user_id).filter(Boolean))]; const activeCodes = codes.filter(v => v.cohort_id === cohort.id && v.active && (!v.expires_at || new Date(v.expires_at) > new Date()) && (v.max_uses == null || v.used_count < v.max_uses)).length; return `<button class="cohort-card" data-open-cohort="${cohort.id}"><div><span class="pill">${esc(programmeMap.get(cohort.programme_id) || 'Programme')}</span><h2>${esc(cohort.name)}</h2><p>${esc(cohort.state || 'All locations')}</p></div><div class="cohort-metrics"><span><strong>${people.length}</strong> participants</span><span><strong>${mentors.length}</strong> mentors</span><span><strong>${activeCodes}</strong> active codes</span></div><small>${mentors.length ? mentors.map(id => mentorMap.get(id)).filter(Boolean).join(', ') : 'No mentor assigned yet'}</small></button>`; }).join('');
    const programmeForm = `<div class="form-grid"><label class="field full">Programme name<input name="name" required></label><label class="field full">Description<textarea name="description"></textarea></label></div>`;
    const cohortForm = `<div class="form-grid"><label class="field">Programme<select name="programme_id" required><option value="">Select programme</option>${programmes.map(v => opt(v.id, v.name)).join('')}</select></label><label class="field">Cohort name<input name="name" required></label><label class="field">State<input name="state"></label><label class="field">Start date<input type="date" name="starts_on"></label><label class="field">End date<input type="date" name="ends_on"></label></div>`;
    const staffForm = `<div class="form-grid"><label class="field full">Full name<input name="display_name" required></label><label class="field full">Email address<input type="email" name="email" required></label><label class="field">Portal role<select name="role"><option value="mentor">Mentor</option><option value="stakeholder">Stakeholder</option><option value="admin">Administrator</option></select></label><label class="field">Invitation expiry<input type="datetime-local" name="valid_until" required></label><p class="help-text full">Share the invitation privately with this person. They create their account using this exact email address and their own password, and can sign in straight away. The invitation works once and expires on the date above.</p></div>`;
    const inviteResult = state.generatedStaffInvite ? `<dialog id="staff-invite-result"><div class="modal-head"><div><h2>Staff invitation created</h2><p>Share the invitation link only with ${esc(state.generatedStaffInvite.display_name)}.</p></div><button class="close-btn" type="button" data-close-dialog>×</button></div><div class="modal-body"><div class="generated-code"><code id="staff-invite-code">${esc(state.generatedStaffInvite.invitation_code)}</code><button class="secondary" id="copy-staff-invite">Copy invitation link</button></div><dl class="definition-list"><dt>Email</dt><dd>${esc(state.generatedStaffInvite.email)}</dd><dt>Role</dt><dd>${esc(state.generatedStaffInvite.invited_role)}</dd><dt>Expires</dt><dd>${esc(dateLabel(state.generatedStaffInvite.expires_at))}</dd></dl><div class="form-actions"><button class="primary" type="button" data-close-dialog>Done</button></div></div></dialog>` : '';
    return `${head('People & access', 'Manage cohorts, participant profiles, mentors and authorised staff.', 'ADMINISTRATION', actions)}<div class="segmented people-tabs"><button class="${state.peopleTab === 'cohorts' ? 'active' : ''}" data-people-tab="cohorts">Cohorts & participants</button><button class="${state.peopleTab === 'staff' ? 'active' : ''}" data-people-tab="staff">Staff access</button></div>${state.peopleTab === 'cohorts' ? `<div class="filters"><label>Search<input data-people-filter="search" value="${esc(state.peopleFilters.search)}" placeholder="Cohort, programme or state"></label><label>Programme<select data-people-filter="programme"><option value="">All programmes</option>${programmes.map(v => opt(v.id, v.name, state.peopleFilters.programme === v.id)).join('')}</select></label><label>State<select data-people-filter="state"><option value="">All states</option>${states.map(v => opt(v, v, state.peopleFilters.state === v)).join('')}</select></label><label>Sort<select data-people-filter="sort"><option value="name" ${state.peopleFilters.sort === 'name' ? 'selected' : ''}>Cohort name</option><option value="participants" ${state.peopleFilters.sort === 'participants' ? 'selected' : ''}>Most participants</option></select></label></div><section class="card"><div class="card-head"><div><h2>Cohorts</h2><p>Open a cohort to manage its participants and mentor coverage.</p></div><span class="pill">${visibleCohorts.length} shown</span></div>${visibleCohorts.length ? `<div class="cohort-grid">${cohortCards}</div>` : empty('No matching cohorts', 'Adjust the filters or create a new cohort.', 'people')}</section>` : `<section class="card section-gap"><div class="card-head"><div><h2>Portal staff</h2><p>Only administrators can issue staff invitations.</p></div><span class="pill">${members.filter(v => v.role !== 'participant').length} accounts</span></div>${members.some(v => v.role !== 'participant') ? staffTable(members) : empty('No staff accounts', 'Invite the first mentor or stakeholder.', 'people')}</section><section class="card"><div class="card-head"><div><h2>Invitation history</h2><p>Accepted and outstanding staff invitations</p></div></div>${invites.length ? `<div class="table-wrap"><table><thead><tr><th>Invitee</th><th>Role</th><th>Code</th><th>Expiry</th><th>Status</th></tr></thead><tbody>${invites.map(v => `<tr><td><strong>${esc(v.display_name)}</strong><small>${esc(v.email)}</small></td><td>${esc(v.role)}</td><td>•••• ${esc(v.code_hint)}</td><td>${esc(dateLabel(v.expires_at))}</td><td><span class="pill ${v.accepted_at ? '' : new Date(v.expires_at) < new Date() ? 'gray' : 'amber'}">${v.accepted_at ? 'Accepted' : new Date(v.expires_at) < new Date() ? 'Expired' : 'Pending'}</span></td></tr>`).join('')}</tbody></table></div>` : empty('No staff invitations', 'Use Invite mentor to create one.', 'people')}</section>`}${modal('programme-modal', 'New programme', 'Create a programme that contains one or more cohorts.', programmeForm, 'Create programme')}${modal('cohort-modal', 'New cohort', 'Create a participant cohort inside a programme.', cohortForm, 'Create cohort')}${modal('staff-invite-modal', 'Invite portal staff', 'Only an administrator can create this invitation.', staffForm, 'Create invitation')}${inviteResult}`;
  }

  async function cohortWorkspace() {
    const [cohorts, programmes, participants, members, codes, access] = await Promise.all([rows('m_cohorts', '*', q => q.eq('id', state.cohortId)), rows('m_programmes', 'id,name'), rows('m_participants', 'id,user_id,cohort_id,mentor_user_id,full_name,business_name,email,state,onboarding_completed_at,active', q => q.eq('cohort_id', state.cohortId).order('full_name')), rows('m_memberships', 'user_id,display_name,role,active', q => q.order('display_name')), rows('m_signup_codes', 'id,cohort_id,code_hint,expires_at,max_uses,used_count,active,created_at', q => q.eq('cohort_id', state.cohortId).order('created_at', { ascending: false })), rows('m_cohort_access', 'user_id,cohort_id', q => q.eq('cohort_id', state.cohortId))]);
    const cohort = cohorts[0]; if (!cohort) { state.cohortId = null; throw new Error('Cohort not found.'); }
    const programmeMap = new Map(programmes.map(v => [v.id, v.name])); const mentors = members.filter(v => v.role === 'mentor' && v.active); const staff = members.filter(v => ['mentor', 'stakeholder'].includes(v.role) && v.active); const memberMap = new Map(members.map(v => [v.user_id, v])); const assigned = access.map(v => memberMap.get(v.user_id)).filter(Boolean); const assignedMentors = new Set(participants.map(v => v.mentor_user_id).filter(Boolean)); const uncovered = participants.filter(v => !v.mentor_user_id).length;
    const actions = `<button class="secondary" id="back-cohorts">Back to cohorts</button><button class="secondary" data-open="cohort-access-modal">Staff visibility</button><button class="primary" data-open="signup-code-modal">${icon('plus')} Generate signup code</button>`;
    const codeForm = `<div class="form-grid"><input type="hidden" name="cohort_id" value="${cohort.id}"><label class="field">Expiry date and time<input type="datetime-local" name="valid_until" required></label><label class="field">Maximum signups<input type="number" name="allowed_uses" min="1" value="100" required></label><p class="help-text full">The full code is shown once. Course access for this cohort is controlled inside each course workspace.</p></div>`;
    const accessForm = `<div class="form-grid"><label class="field full">Mentor or stakeholder<select name="user_id" required><option value="">Select staff account</option>${staff.map(v => opt(v.user_id, `${v.display_name} · ${v.role}`)).join('')}</select></label><input type="hidden" name="cohort_id" value="${cohort.id}"></div>`;
    const result = state.generatedCode ? `<dialog id="generated-code-modal"><div class="modal-head"><div><h2>Signup code created</h2><p>Share this code only with the intended participants.</p></div><button class="close-btn" type="button" data-close-dialog>×</button></div><div class="modal-body"><div class="generated-code"><code id="generated-code-value">${esc(state.generatedCode.signup_code)}</code><button class="secondary" id="copy-generated-code">Copy code</button></div><dl class="definition-list"><dt>Cohort</dt><dd>${esc(cohort.name)}</dd><dt>Expires</dt><dd>${esc(dateLabel(state.generatedCode.expires_at))}</dd><dt>Maximum signups</dt><dd>${esc(state.generatedCode.max_uses ?? 'Unlimited')}</dd></dl><div class="form-actions"><button class="primary" type="button" data-close-dialog>Done</button></div></div></dialog>` : '';
    return `${head(cohort.name, `${programmeMap.get(cohort.programme_id) || 'Programme'} · ${cohort.state || 'All locations'}`, 'COHORT WORKSPACE', actions)}<div class="stats compact-stats">${stat('Participants', participants.length, 'Registered in this cohort')}${stat('Completed profiles', participants.filter(v => v.onboarding_completed_at).length, 'Business baseline supplied')}${stat('Assigned mentors', assignedMentors.size, `${uncovered} participants unassigned`)}${stat('Staff visibility', assigned.length, assigned.map(v => v.display_name).join(', ') || 'No additional staff')}</div><section class="card section-gap"><div class="card-head"><div><h2>Participants and mentor assignment</h2><p>Profiles appear automatically after cohort-code registration.</p></div></div>${participants.length ? participantTable(participants, mentors, true) : empty('Waiting for participant signups', 'Generate a code and share it with this cohort.', 'people')}</section><section class="card"><div class="card-head"><div><h2>Signup codes</h2><p>Only the last four characters remain visible after creation.</p></div></div>${codes.length ? `<div class="table-wrap"><table><thead><tr><th>Code</th><th>Usage</th><th>Expiry</th><th>Status</th></tr></thead><tbody>${codes.map(v => { const available = v.active && (!v.expires_at || new Date(v.expires_at) > new Date()) && (v.max_uses == null || v.used_count < v.max_uses); return `<tr><td><strong>•••• ${esc(v.code_hint)}</strong></td><td>${v.used_count} / ${v.max_uses ?? '∞'}</td><td>${esc(dateLabel(v.expires_at))}</td><td><span class="pill ${available ? '' : 'gray'}">${available ? 'Available' : 'Closed'}</span></td></tr>`; }).join('')}</tbody></table></div>` : empty('No signup codes yet', 'Generate the first private code for this cohort.', 'people')}</section>${modal('signup-code-modal', 'Generate cohort signup code', `New participants will automatically join ${cohort.name}.`, codeForm, 'Generate code')}${modal('cohort-access-modal', 'Grant staff visibility', 'Give a mentor or stakeholder visibility into this cohort.', accessForm, 'Grant access')}${result}`;
  }

  async function participantProfile(participantId = state.participantId) {
    const [profiles, cohorts, programmes, checkins, attendance, assignments, submissions] = await Promise.all([rows('m_participants', '*', q => q.eq('id', participantId)), rows('m_cohorts', 'id,programme_id,name,state'), rows('m_programmes', 'id,name'), rows('m_business_checkins', '*', q => q.eq('participant_id', participantId).order('reporting_month', { ascending: false })), rows('m_attendance_records', 'status,participant_id', q => q.eq('participant_id', participantId)), rows('m_module_assignments', 'module_id,participant_id', q => q.eq('participant_id', participantId)), rows('m_assessment_submissions', 'assessment_id,status,passed,final_score,participant_id', q => q.eq('participant_id', participantId))]);
    const profile = profiles[0]; if (!profile) throw new Error('Participant profile not found.');
    const cohort = cohorts.find(v => v.id === profile.cohort_id); const programme = programmes.find(v => v.id === cohort?.programme_id); const own = state.member.role === 'participant' && profile.user_id === state.session.user.id;
    let avatarUrl = ''; if (profile.avatar_path) { const { data } = await state.client.storage.from('m-participant-avatars').createSignedUrl(profile.avatar_path, 3600); avatarUrl = data?.signedUrl || ''; }
    const marked = attendance.filter(v => v.status !== 'unmarked'); const attendanceRate = marked.length ? Math.round(marked.filter(v => v.status === 'present').length / marked.length * 100) : 0; const passed = submissions.filter(v => v.passed).length; const latest = checkins[0]; const currentProfit = latest ? Number(latest.net_profit ?? Number(latest.sales) - Number(latest.operating_costs)) : 0; const baseline = Number(profile.baseline_profit || 0); const growth = baseline ? Math.round((currentProfit - baseline) / Math.abs(baseline) * 100) : 0;
    if (own) {
      const mandatory = !profile.onboarding_completed_at;
      const social = await socialData(profile.id);
      const form = `<form id="business-profile-form" class="card profile-form"><div class="profile-form-intro"><div class="profile-photo large">${avatarUrl ? `<img src="${esc(avatarUrl)}" alt="${esc(profile.full_name)}">` : icon('people')}</div><div><span class="pill ${mandatory ? 'amber' : ''}">${tx(mandatory ? 'Required setup' : 'Profile active')}</span><h2>${tx(mandatory ? 'Tell us about your business' : 'Update your business profile')}</h2><p>${tx(mandatory ? 'Complete this once before entering your learning workspace. Rough estimates are fine.' : 'Keep your business and starting-point information up to date.')}</p></div></div>${baselineFields(profile, baselineSocial(social), { photo: true })}<div class="form-error" role="alert" hidden></div><div class="form-actions"><button class="primary" type="submit">${tx(mandatory ? 'Complete profile and continue' : 'Save profile changes')}</button></div></form>`;
      return `${head(t(mandatory ? 'Complete your profile' : 'My profile'), t(mandatory ? 'Your business baseline helps the programme measure real progress.' : 'Your participant and business information.'), t('PARTICIPANT PROFILE'))}${mandatory ? `<section class="notice amber">${tx('Business onboarding is required before courses and monthly monitoring are unlocked.')}</section><div class="onboarding-lang"><span>${tx('Prefer another language?')}</span>${langSwitch()}</div>` : ''}${form}`;
    }
    const back = state.member.role === 'admin' ? (state.cohortId ? 'Back to cohort' : 'Back to people') : 'Back to mentees';
    const social = await socialData(profile.id); const canEnter = ['admin', 'mentor'].includes(state.member.role);
    const entryActions = canEnter ? '<button class="secondary" data-open="staff-baseline-modal">Edit sign-up baseline</button><button class="primary" data-open="staff-monthly-modal">Add monthly update</button>' : '';
    const entryModals = canEnter ? `${modal('staff-baseline-modal', 'Sign-up baseline', `Entering for ${profile.full_name}. Rough estimates are fine; the record shows you entered it.`, baselineFields(profile, baselineSocial(social)), 'Save baseline')}${modal('staff-monthly-modal', 'Monthly update', `Entering for ${profile.full_name}. The record shows you entered it.`, monthlyFields(profile, checkins[0], social.accounts), 'Save update')}` : '';
    return `${head(profile.full_name, `${programme?.name || 'Programme'} · ${cohort?.name || 'Cohort'}`, 'PARTICIPANT PROFILE', `<button class="secondary" id="back-participant-profile">${back}</button>${entryActions}`)}<section class="card profile-overview"><div class="profile-hero"><div class="profile-photo">${avatarUrl ? `<img src="${esc(avatarUrl)}" alt="${esc(profile.full_name)}">` : icon('people')}</div><div><span class="pill ${profile.onboarding_completed_at ? '' : 'amber'}">${profile.onboarding_completed_at ? 'Profile complete' : 'Onboarding incomplete'}</span><h2>${esc(profile.business_name || 'Business not provided')}</h2><p>${esc(profile.business_description || 'No business description has been submitted.')}</p></div></div><div class="stats compact-stats">${stat('Baseline profit', money(profile.baseline_profit), profile.baseline_month ? dateLabel(profile.baseline_month) : 'No baseline month')}${stat('Latest monthly profit', latest ? money(currentProfit) : '—', latest ? monthLabel(latest.reporting_month) : 'No monthly submission')}${stat('Profit growth', latest && baseline ? `${growth >= 0 ? '+' : ''}${growth}%` : '—', 'Compared with baseline')}${stat('Attendance', `${attendanceRate}%`, `${marked.length} marked classes`)}</div><div class="definition-grid"><div><dt>Sector</dt><dd>${esc(profile.sector || '—')}</dd></div><div><dt>State</dt><dd>${esc(profile.state || '—')}</dd></div><div><dt>Registration</dt><dd>${esc(profile.registration_status || '—')}</dd></div><div><dt>Employees at sign-up</dt><dd>${esc(profile.employee_count ?? '—')}</dd></div><div><dt>Customers at sign-up</dt><dd>${esc(profile.baseline_customers ?? 'Not sure')}</dd></div><div><dt>Online sales at sign-up</dt><dd>${profile.baseline_online_sales == null ? 'Not sure' : money(profile.baseline_online_sales)}</dd></div><div><dt>Sales channels</dt><dd>${esc((profile.baseline_channels || []).join(', ') || '—')}</dd></div><div><dt>Assigned modules</dt><dd>${assignments.length}</dd></div><div><dt>Passed assessments</dt><dd>${passed}</dd></div><div><dt>Business goal</dt><dd>${esc(profile.goal || '—')}</dd></div><div><dt>Contact</dt><dd>${esc(profile.email || profile.phone || '—')}</dd></div></div></section><section class="card"><div class="card-head"><div><h2>Monthly business performance</h2><p>Participant-published monitoring records</p></div></div>${checkins.length ? businessTable(checkins) : empty('No monthly updates', 'No monthly update has been published yet.', 'business')}</section><section class="card"><div class="card-head"><div><h2>Social media</h2><p>Monthly figures and verification status</p></div></div>${socialHistory(social)}</section>${entryModals}`;
  }

  async function learning() { return state.member.role === 'admin' ? courseAdmin() : participantLearning(); }
  async function courseAdmin() {
    if (state.assessmentId) return assessmentBuilder(); if (state.courseId) return courseWorkspace();
    const [courses, modules, resources, assessments, access] = await Promise.all([rows('m_courses', '*', q => q.order('created_at', { ascending: false })), rows('m_modules', 'id,course_id,published'), rows('m_module_resources', 'id,module_id'), rows('m_assessments', 'id,module_id,published'), rows('m_course_cohort_access', 'course_id,cohort_id')]);
    let visible = courses.filter(v => !state.courseFilters.search || `${v.title} ${v.description || ''}`.toLowerCase().includes(state.courseFilters.search.toLowerCase()));
    visible.sort(state.courseFilters.sort === 'title' ? (a, b) => a.title.localeCompare(b.title) : state.courseFilters.sort === 'modules' ? (a, b) => modules.filter(v => v.course_id === b.id).length - modules.filter(v => v.course_id === a.id).length : (a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const courseForm = `<div class="form-grid"><label class="field full">Course title<input name="title" required></label><label class="field full">Description<textarea name="description" placeholder="Purpose, audience and expected outcomes"></textarea></label></div>`;
    const cards = visible.map(course => { const courseModules = modules.filter(v => v.course_id === course.id); const moduleIds = new Set(courseModules.map(v => v.id)); return `<button class="project-card" data-open-course="${course.id}"><div class="project-card-top">${course.active ? '<span class="pill">Course workspace</span>' : '<span class="pill amber">Hidden from participants</span>'}<span class="project-arrow">→</span></div><h2>${esc(course.title)}</h2><p>${esc(course.description || 'No course description yet.')}</p><div class="project-stats"><span><strong>${courseModules.length}</strong> modules</span><span><strong>${resources.filter(v => moduleIds.has(v.module_id)).length}</strong> learning items</span><span><strong>${assessments.filter(v => moduleIds.has(v.module_id)).length}</strong> assessments</span><span><strong>${access.filter(v => v.course_id === course.id).length}</strong> cohorts</span></div><small>Open workspace to manage the learning path and cohort access</small></button>`; }).join('');
    return `${head('Courses', 'Build structured learning journeys and grant access by cohort.', 'COURSE MANAGEMENT', `<button class="primary" data-open="course-modal">${icon('plus')} Create course</button>`)}<div class="filters"><label>Search courses<input data-course-filter="search" value="${esc(state.courseFilters.search)}" placeholder="Course title or description"></label><label>Sort by<select data-course-filter="sort"><option value="newest" ${state.courseFilters.sort === 'newest' ? 'selected' : ''}>Newest first</option><option value="title" ${state.courseFilters.sort === 'title' ? 'selected' : ''}>Course title</option><option value="modules" ${state.courseFilters.sort === 'modules' ? 'selected' : ''}>Most modules</option></select></label><span class="filter-summary">${visible.length} of ${courses.length} courses</span></div>${visible.length ? `<div class="project-grid">${cards}</div>` : `<section class="card">${empty('No matching courses', 'Create a course or adjust the search.', 'learning')}</section>`}${modal('course-modal', 'Create course workspace', 'Give the course a clear purpose. Modules and cohort access are managed inside it.', courseForm, 'Create course')}`;
  }

  function toLocalInput(value) { if (!value) return ''; const d = new Date(value); const pad = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  // "Label | https://link" per line -> [{ label, url }]
  function parseFiles(text) {
    const lines = String(text || '').split(/\r?\n/).map(v => v.trim()).filter(Boolean); if (lines.length > 20) throw new Error('Attach at most 20 files.');
    return lines.map((line, index) => { const parts = line.split('|').map(v => v.trim()); const url = parts.length > 1 ? parts.slice(1).join('|') : parts[0]; const label = parts.length > 1 ? parts[0] : ''; if (!/^https?:\/\//i.test(url)) throw new Error(`File line ${index + 1}: add a link starting with https://`); return { label: label || hostLabel(url), url }; });
  }
  function builderItem(entry, index, total, questions) {
    const { kind, row } = entry; const quiz = kind === 'assessment'; const files = Array.isArray(row.files) ? row.files : [];
    const meta = quiz ? [typeLabels[row.grading_mode], plural(questions.filter(q => q.assessment_id === row.id).length, 'question'), row.time_limit_minutes ? `${row.time_limit_minutes} min limit` : 'No time limit', row.max_attempts == null ? 'Unlimited attempts' : plural(row.max_attempts, 'attempt'), row.due_at ? `Due ${dateTimeLabel(row.due_at)}` : null, `${row.points} pts`]
      : [typeLabels[row.kind], row.duration_minutes ? `${row.duration_minutes} min` : null, `${row.points} pts`, row.transcript ? 'Transcript' : null, files.length ? plural(files.length, 'file') : null];
    return `<li class="builder-item"><div class="move-buttons"><button class="icon-btn" data-move-item="${kind}:${row.id}" data-direction="up" ${index === 0 ? 'disabled' : ''} aria-label="Move ${esc(row.title)} up">↑</button><button class="icon-btn" data-move-item="${kind}:${row.id}" data-direction="down" ${index === total - 1 ? 'disabled' : ''} aria-label="Move ${esc(row.title)} down">↓</button></div><span class="content-icon ${quiz ? 'test' : row.kind}">${icon(quiz ? 'test' : row.kind)}</span><div class="builder-item-text"><strong>${index + 1}. ${esc(row.title)}</strong><small>${esc(meta.filter(Boolean).join(' · '))}</small></div>${quiz ? `<span class="pill ${row.published ? '' : 'amber'}">${row.published ? 'Published' : 'Draft'}</span><button class="secondary btn-sm" data-open-assessment="${row.id}">Open builder</button>` : `<span class="pill ${row.required ? '' : 'gray'}">${row.required ? 'Required' : 'Optional'}</span><button class="secondary btn-sm" data-edit-resource="${row.id}">Edit</button>`}<button class="icon-btn delete-icon" data-delete-item="${kind}:${row.id}" data-name="${esc(row.title)}" aria-label="Delete ${esc(row.title)}" title="Delete">${icon('trash')}</button></li>`;
  }
  function fillContentForm(moduleId, resource = null) {
    const dialog = $('content-modal'); const form = dialog.querySelector('form'); form.reset(); setFormError(form, ''); const f = form.elements;
    dialog.querySelector('.modal-head h2').textContent = resource ? 'Edit learning item' : 'Add learning item';
    form.querySelector('[type=submit]').textContent = resource ? 'Save changes' : 'Add learning item';
    f.module_id.value = moduleId; f.resource_id.value = resource?.id || '';
    const kind = resource?.kind || 'video'; form.querySelector(`[name=kind][value=${kind}]`).checked = true;
    if (resource) { f.title.value = resource.title; f.content.value = resource.content || ''; f.external_url.value = resource.external_url || ''; f.duration_minutes.value = resource.duration_minutes ?? ''; f.points.value = resource.points ?? 10; f.transcript.value = resource.transcript || ''; f.files.value = (resource.files || []).map(f => `${f.label} | ${f.url}`).join('\n'); f.required.checked = resource.required; }
    showContentFields(kind); dialog.showModal();
  }
  function showContentFields(kind) { const form = $('content-modal-form'); if (!form) return; form.querySelector('[data-content-text]').hidden = kind !== 'reading'; form.querySelector('[data-content-url]').hidden = kind === 'reading'; form.querySelector('[data-transcript]').hidden = kind !== 'video'; }

  async function courseWorkspace() {
    const [courseRows, modules, resources, assessments, questions, cohorts, programmes, cohortAccess] = await Promise.all([rows('m_courses', '*', q => q.eq('id', state.courseId)), rows('m_modules', '*', q => q.eq('course_id', state.courseId).order('sequence_number')), rows('m_module_resources', '*', q => q.order('sequence_number')), rows('m_assessments', '*', q => q.order('sequence_number')), rows('m_assessment_questions', 'id,assessment_id'), rows('m_cohorts', 'id,programme_id,name,state', q => q.order('name')), rows('m_programmes', 'id,name'), rows('m_course_cohort_access', 'course_id,cohort_id,assigned_at', q => q.eq('course_id', state.courseId))]);
    const course = courseRows[0]; if (!course) { state.courseId = null; throw new Error('Course not found.'); }
    const moduleIds = new Set(modules.map(v => v.id)); const programmeMap = new Map(programmes.map(v => [v.id, v.name])); const accessIds = new Set(cohortAccess.map(v => v.cohort_id)); state.resourceCache = new Map(resources.map(v => [v.id, v]));
    const moduleForm = `<div class="form-grid"><input type="hidden" name="course_id" value="${course.id}"><label class="field">Module order<input type="number" name="sequence_number" min="1" value="${modules.length + 1}" required></label><label class="field">Pass mark (%)<input type="number" name="pass_mark" min="0" max="100" value="70" required></label><label class="field full">Module title<input name="title" required></label><label class="field full">Description<textarea name="description"></textarea></label><label class="field">Initial visibility<select name="published"><option value="false">Draft</option><option value="true">Published</option></select></label></div>`;
    const contentForm = `<input type="hidden" name="module_id"><input type="hidden" name="resource_id"><div class="content-type-picker"><label><input type="radio" name="kind" value="video" checked><span>${icon('video')}<b>Video</b><small>YouTube, Vimeo or Google Drive plays in the portal</small></span></label><label><input type="radio" name="kind" value="reading"><span>${icon('reading')}<b>Reading</b><small>Lesson text inside the portal</small></span></label><label><input type="radio" name="kind" value="workbook"><span>${icon('workbook')}<b>Workbook</b><small>Download or document link</small></span></label></div><div class="form-grid"><label class="field full">Item title<input name="title" required maxlength="180"></label><label class="field full" data-content-text hidden>Lesson text<textarea name="content" rows="8"></textarea><small>Leave a blank line between paragraphs.</small></label><label class="field full" data-content-url>Link<input type="url" name="external_url" placeholder="https://"><small>Videos: paste a YouTube, Vimeo or Google Drive link to play it inside the portal. For Google Drive, share the file as “Anyone with the link”.</small></label><label class="field">Duration (minutes)<input type="number" name="duration_minutes" min="1" max="600" placeholder="e.g. 5"></label><label class="field">Points<input type="number" name="points" min="0" max="1000" value="10" required></label><label class="field full" data-transcript>Transcript<textarea name="transcript" rows="5" placeholder="Optional. Shown in the Transcript panel beside the video."></textarea></label><label class="field full">Downloadable files<textarea name="files" rows="3" placeholder="Optional. One per line: Label | https://link"></textarea><small>Shareable links (for example Google Drive), shown in the Files panel.</small></label><label class="field checkbox-field full"><input type="checkbox" name="required" value="true" checked> Required: participants must finish this before the next item unlocks</label></div>`;
    const assessmentForm = `<input type="hidden" name="module_id"><div class="form-grid"><label class="field full">Title<input name="title" required maxlength="180"></label><label class="field full">Instructions<textarea name="description"></textarea></label><label class="field">Grading approach<select name="grading_mode"><option value="automatic">Automatic quiz</option><option value="mentor">Mentor-graded assignment</option><option value="mixed">Mixed assessment</option></select></label><label class="field">Pass mark (%)<input type="number" name="pass_mark" min="0" max="100" value="70" required></label><label class="field">Attempts allowed<input type="number" name="max_attempts" min="1" max="100" value="1" placeholder="Unlimited"><small>Leave blank for unlimited attempts.</small></label><label class="field">Time limit (minutes)<input type="number" name="time_limit_minutes" min="1" max="600" placeholder="No limit"></label><label class="field">Due date<input type="datetime-local" name="due_at"><small>Shown to participants. Late work is still accepted.</small></label><label class="field">Points<input type="number" name="points" min="0" max="1000" value="20" required></label><p class="help-text full">New assessments are added at the end of the module. Use the arrows to move them. Participants must pass it before later items unlock.</p></div>`;
    const cohortForm = `<div class="form-grid"><label class="field full">Cohort<select name="cohort_id" required><option value="">Select cohort</option>${cohorts.filter(v => !accessIds.has(v.id)).map(v => opt(v.id, `${v.name} · ${programmeMap.get(v.programme_id) || 'Programme'}`)).join('')}</select></label><input type="hidden" name="course_id" value="${course.id}"><p class="help-text full">All current participants—and future participants who join this cohort—will receive the course automatically.</p></div>`;
    const moduleCards = modules.map(module => { const items = [...resources.filter(v => v.module_id === module.id).map(row => ({ kind: 'resource', row })), ...assessments.filter(v => v.module_id === module.id).map(row => ({ kind: 'assessment', row }))].sort((a, b) => (a.row.item_position - b.row.item_position) || (a.kind === b.kind ? 0 : a.kind === 'resource' ? -1 : 1) || String(a.row.created_at).localeCompare(String(b.row.created_at))); return `<section class="module-workspace"><div class="module-workspace-head"><div class="module-title"><span class="module-index">${module.sequence_number}</span><div><div class="module-kicker">MODULE ${module.sequence_number}</div><h2>${esc(module.title)}</h2><p>${esc(module.description || 'No module description.')}</p></div></div><div class="actions"><span class="pill ${module.published ? '' : 'amber'}">${module.published ? 'Published' : 'Draft'}</span><button class="secondary btn-sm" data-toggle-module="${module.id}" data-published="${module.published}">${module.published ? 'Unpublish' : 'Publish'}</button><button class="danger btn-sm" data-delete-module="${module.id}" data-name="${esc(module.title)}">Delete</button></div></div><div class="module-items"><div class="subhead"><div><h3>Module items</h3><small>Participants work through these in order. Each required item unlocks the next.</small></div><div class="actions"><button class="secondary btn-sm" data-add-content="${module.id}">+ Learning item</button><button class="secondary btn-sm" data-new-assessment="${module.id}">+ Quiz or assignment</button></div></div>${items.length ? `<ol class="builder-items">${items.map((entry, index) => builderItem(entry, index, items.length, questions)).join('')}</ol>` : '<div class="mini-empty">No items yet. Add a video, reading, workbook or quiz.</div>'}</div></section>`; }).join('');
    const accessChips = cohortAccess.map(v => { const cohort = cohorts.find(c => c.id === v.cohort_id); return `<span class="access-chip"><span><b>${esc(cohort?.name || 'Cohort')}</b><small>${esc(programmeMap.get(cohort?.programme_id) || '')}</small></span><button data-remove-course-cohort="${v.cohort_id}" aria-label="Remove access">×</button></span>`; }).join('');
    const actions = `<button class="secondary" id="back-courses">Back to courses</button><button class="secondary" data-archive-course="${course.id}" data-active="${course.active}">${course.active ? 'Hide from participants' : 'Show to participants'}</button><button class="danger" data-delete-course="${course.id}">Delete course</button><button class="secondary" data-open="course-access-modal">Manage cohort access</button><button class="primary" data-open="module-modal">${icon('plus')} Add module</button>`;
    return `${head(course.title, course.description || 'Course project workspace', 'COURSE WORKSPACE', actions)}${course.active ? '' : '<section class="notice amber">This course is hidden from participants. Choose <b>Show to participants</b> to make it available again.</section>'}<div class="course-summary"><div><strong>${modules.length}</strong><span>Ordered modules</span></div><div><strong>${resources.filter(v => moduleIds.has(v.module_id)).length}</strong><span>Learning items</span></div><div><strong>${assessments.filter(v => moduleIds.has(v.module_id)).length}</strong><span>Assessments</span></div><div><strong>${cohortAccess.length}</strong><span>Cohorts with access</span></div></div><section class="card course-access-strip"><div><h2>Cohort access</h2><p>Participants receive this course through their cohort, not individual assignment.</p></div><div class="access-chips">${accessChips || '<span class="muted">No cohorts assigned yet.</span>'}</div></section>${modules.length ? moduleCards : `<section class="card">${empty('Add the first module', 'Modules create the required learning sequence.', 'learning')}</section>`}${modal('module-modal', 'Add module', `Build the next stage of ${course.title}.`, moduleForm, 'Add module')}${modal('content-modal', 'Add learning item', 'Choose the format. Required items must be finished before the next item unlocks.', contentForm, 'Add learning item')}${modal('assessment-modal', 'Create assessment', 'Set the order, grading method and attempt rule.', assessmentForm, 'Open assessment builder')}${modal('course-access-modal', 'Grant cohort access', 'Assign this complete learning journey to a cohort.', cohortForm, 'Grant access')}`;
  }

  async function assessmentBuilder() {
    const [assessmentRows, questions, keys] = await Promise.all([rows('m_assessments', '*', q => q.eq('id', state.assessmentId)), rows('m_assessment_questions', '*', q => q.eq('assessment_id', state.assessmentId).order('sequence_number')), rows('m_assessment_keys', '*')]);
    const assessment = assessmentRows[0]; if (!assessment) { state.assessmentId = null; throw new Error('Assessment not found.'); } const keyMap = new Map(keys.map(v => [v.question_id, v]));
    const questionForm = `<div class="form-grid"><label class="field">Question type<select name="question_type" id="question-type"><option value="multiple_choice">Multiple choice</option><option value="checkboxes">Checkboxes</option><option value="short_text">Short answer</option><option value="long_text">Long answer</option><option value="file_url">Assignment / file link</option></select></label><label class="field">Points<input type="number" name="points" min="0.5" step="0.5" value="1" required></label><label class="field full">Question or instruction<textarea name="prompt" required></textarea></label><div class="full" data-auto-question><label class="field">Answer choices, one per line<textarea name="options" placeholder="First choice&#10;Second choice&#10;Third choice"></textarea></label><label class="field">Correct choice number(s)<input name="correct_options" placeholder="1 for multiple choice, or 1,3 for checkboxes"><small>Use the choice numbers in the same order as above.</small></label><label class="field">Answer feedback<textarea name="explanation"></textarea></label></div><label class="field">Question order<input type="number" name="sequence_number" min="1" value="${questions.length + 1}" required></label><label class="field checkbox-field"><input type="checkbox" name="required" value="true" checked> Required question</label><p class="help-text full" data-manual-question hidden>This response will enter the assigned mentor's grading queue.</p></div>`;
    const cards = questions.map((question, index) => { const key = keyMap.get(question.id); const answer = key ? (Array.isArray(key.correct_answer) ? key.correct_answer.join(', ') : key.correct_answer) : 'Mentor graded'; return `<article class="question-card"><div class="question-number">${index + 1}</div><div><div class="question-meta"><span class="pill ${key ? 'blue' : 'amber'}">${esc(typeLabels[question.question_type] || question.question_type)}</span><span>${question.points} point${Number(question.points) === 1 ? '' : 's'}</span><span>${question.required ? 'Required' : 'Optional'}</span></div><h3>${esc(question.prompt)}</h3>${question.options ? `<div class="option-preview">${question.options.map((v, i) => `<span>${i + 1}. ${esc(v)}</span>`).join('')}</div>` : ''}<small>Answer: ${esc(answer)}</small></div><button class="danger btn-sm" data-delete-question="${question.id}">Remove</button></article>`; }).join('');
    const actions = `<button class="secondary" id="back-course-workspace">Back to course</button><button class="secondary" data-open="assessment-settings-modal">Settings</button><button class="danger" data-delete-item="assessment:${assessment.id}" data-name="${esc(assessment.title)}">Delete</button><button class="secondary" id="toggle-assessment" data-published="${assessment.published}">${assessment.published ? 'Unpublish' : 'Publish assessment'}</button><button class="primary" data-open="question-modal">${icon('plus')} Add question</button>`;
    return `${head(assessment.title, assessment.description || 'Build and publish the assessment.', 'ASSESSMENT BUILDER', actions)}<div class="builder-banner"><div><span class="pill ${assessment.published ? '' : 'amber'}">${assessment.published ? 'Published' : 'Draft'}</span><h2>${questions.length} questions · ${questions.reduce((sum, v) => sum + Number(v.points), 0)} total points</h2><p>Pass mark ${Number(assessment.pass_mark)}% · ${assessment.max_attempts == null ? 'Unlimited attempts' : plural(assessment.max_attempts, 'attempt')} · ${assessment.time_limit_minutes ? `${assessment.time_limit_minutes} min time limit` : 'No time limit'} · ${assessment.due_at ? `Due ${esc(dateTimeLabel(assessment.due_at))}` : 'No due date'} · ${assessment.points} points · ${esc(typeLabels[assessment.grading_mode] || assessment.grading_mode)}</p></div><div class="builder-legend"><span><i class="auto-dot"></i> Automatic</span><span><i class="manual-dot"></i> Mentor review</span></div></div><section class="card"><div class="card-head"><div><h2>Questions</h2><p>Add as many response types as the assessment requires.</p></div></div>${questions.length ? `<div class="question-list">${cards}</div>` : empty('Add the first question', 'Use automatic or mentor-graded response types.', 'grading')}</section>${modal('question-modal', 'Add question', 'Choose how the participant should respond.', questionForm, 'Add question')}${modal('assessment-settings-modal', 'Assessment settings', 'Changes apply to new attempts.', `<input type="hidden" name="assessment_id" value="${assessment.id}"><div class="form-grid"><label class="field full">Title<input name="title" required maxlength="180" value="${esc(assessment.title)}"></label><label class="field full">Instructions<textarea name="description">${esc(assessment.description || '')}</textarea></label><label class="field">Pass mark (%)<input type="number" name="pass_mark" min="0" max="100" value="${Number(assessment.pass_mark)}" required></label><label class="field">Attempts allowed<input type="number" name="max_attempts" min="1" max="100" value="${assessment.max_attempts ?? ''}" placeholder="Unlimited"><small>Leave blank for unlimited attempts.</small></label><label class="field">Time limit (minutes)<input type="number" name="time_limit_minutes" min="1" max="600" value="${assessment.time_limit_minutes ?? ''}" placeholder="No limit"></label><label class="field">Due date<input type="datetime-local" name="due_at" value="${toLocalInput(assessment.due_at)}"></label><label class="field">Points<input type="number" name="points" min="0" max="1000" value="${assessment.points ?? 20}" required></label></div>`, 'Save settings')}`;
  }

  // ---------- Participant learning player ----------
  // One course at a time: outline on the left, one item in the middle, tools on the right.
  // Order, locks, scores and points come from m_course_outline() so the browser never decides access.
  const isAssessment = item => item.item_kind === 'assessment';
  const itemKey = item => `${item.item_kind}:${item.item_id}`;
  const plural = (n, word) => (state.lang === 'ms' ? `${n} ${I18N.msNouns?.[word] || word}` : `${n} ${word}${Number(n) === 1 ? '' : 's'}`);
  function itemTypeLabel(item) { return t(typeLabels[item.item_type] || item.item_type); }
  function itemMeta(item) {
    const parts = [itemTypeLabel(item)];
    if (item.duration_minutes) parts.push(t('{n} min', { n: item.duration_minutes }));
    else if (isAssessment(item) && Number(item.question_count)) parts.push(plural(item.question_count, 'question'));
    if (isAssessment(item) && item.best_score != null) parts.push(t('Grade: {score}%', { score: Number(item.best_score) }));
    return parts.join(' • ');
  }
  function dateTimeLabel(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function localDay(value) { const d = new Date(value); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }
  function safeUrl(value) { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : '#'; } catch { return '#'; } }
  function hostLabel(value) { try { return new URL(value).hostname.replace(/^www\./, ''); } catch { return 'Link'; } }
  function formatText(text) { return String(text || '').trim().split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join(''); }
  // YouTube, Vimeo and Google Drive play inside the page (allowed by the site's frame-src policy); anything else opens on its host.
  function videoEmbed(value) {
    let url; try { url = new URL(value); } catch { return null; }
    const host = url.hostname.replace(/^www\.|^m\./, '');
    let id = null;
    if (host === 'youtu.be') id = url.pathname.slice(1);
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = url.searchParams.get('v') || (url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/) || [])[1];
    if (id && /^[\w-]{6,20}$/.test(id)) return `<iframe src="https://www.youtube.com/embed/${id}?rel=0" referrerpolicy="strict-origin-when-cross-origin" title="Video player" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
    const vimeo = host === 'vimeo.com' ? (url.pathname.match(/^\/(\d+)/) || [])[1] : host === 'player.vimeo.com' ? (url.pathname.match(/^\/video\/(\d+)/) || [])[1] : null;
    if (vimeo) return `<iframe src="https://player.vimeo.com/video/${vimeo}" title="Video player" allow="fullscreen; picture-in-picture" allowfullscreen></iframe>`;
    const drive = url.hostname === 'drive.google.com' ? ((url.pathname.match(/^\/file\/d\/([\w-]+)/) || [])[1] || url.searchParams.get('id')) : null;
    if (drive && /^[\w-]{10,100}$/.test(drive)) return `<iframe src="https://drive.google.com/file/d/${drive}/preview" title="Video player" allow="autoplay; fullscreen" allowfullscreen></iframe>`;
    if (/\.supabase\.co$/.test(url.hostname) && /\.(mp4|webm|ogg)$/i.test(url.pathname)) return `<video controls preload="metadata" src="${esc(url.href)}"></video>`;
    return null;
  }
  function learningStats(outline) {
    const today = localDay(Date.now()); const done = outline.filter(v => v.done); const doneToday = done.filter(v => localDay(v.done_at) === today);
    const sum = list => list.filter(itemPassed).reduce((total, v) => total + Number(v.points || 0), 0);
    return { total: outline.length, done: done.length, percent: outline.length ? Math.round(done.length / outline.length * 100) : 0, doneToday: doneToday.length, pointsToday: sum(doneToday), points: sum(done) };
  }
  // Submitted mentor-graded work counts as done for unlocking (migration 008); a pass is still needed for points.
  function itemPassed(item) { return !isAssessment(item) ? item.done : item.best_score != null && Number(item.best_score) >= Number(item.pass_mark); }
  function nextItem(outline) { return outline.find(v => !v.done && !v.locked && !v.awaiting_review) || outline.find(v => !v.done && !v.locked) || null; }
  function blockerFor(outline, item) { return outline.slice(0, outline.indexOf(item)).find(v => v.required && !v.done) || null; }
  function groupModules(outline) {
    const modules = [];
    outline.forEach(item => { let module = modules.find(v => v.id === item.module_id); if (!module) { module = { id: item.module_id, number: item.module_number, title: item.module_title, description: item.module_description, locked: item.module_locked, completed: item.module_completed, items: [] }; modules.push(module); } module.items.push(item); });
    return modules;
  }
  function openItem(item) { state.itemId = null; state.assessmentId = null; state.quiz = false; if (!item) return; if (isAssessment(item)) state.assessmentId = item.item_id; else state.itemId = item.item_id; }
  function attemptState(started, assessmentId) { return { id: started.attempt_id, assessmentId, deadline: started.deadline_at ? new Date(started.deadline_at).getTime() : null, offset: new Date(started.server_now).getTime() - Date.now() }; }

  async function participantLearning() {
    if (!state.participantId) { const profiles = await rows('m_participants', 'id', q => q.eq('user_id', state.session.user.id)); state.participantId = profiles[0]?.id || null; }
    return state.courseId ? coursePlayer() : myCourses();
  }

  // ---------- Participant reminders (phase 3) ----------
  // The update for a month is due on the 10th of the following month (the browser's date, Malaysia time in practice).
  function updateDue(month) {
    const start = new Date(`${String(month).slice(0, 10)}T00:00:00`); const due = new Date(start.getFullYear(), start.getMonth() + 1, 10);
    const today = new Date(); today.setHours(0, 0, 0, 0); const days = Math.round((due - today) / 86400000);
    return { month: monthLabel(month), date: due.toLocaleDateString(locale(), { day: 'numeric', month: 'long' }), days, late: days < 0 };
  }
  function reminderBanners(r, where) {
    if (!r) return '';
    const banners = []; const social = Number(r.social_missing || 0); const queried = Number(r.queried || 0);
    if (r.expected && (!r.has_update || social)) {
      const due = updateDue(r.month); const vars = { month: due.month, date: due.date };
      const text = !r.has_update ? (due.late ? 'Your {month} business update is overdue. It was due on {date}.' : 'Your {month} business update is due by {date}.') : (due.late ? 'Your {month} social media figures are overdue. They were due on {date}.' : 'Your {month} social media figures are due by {date}.');
      const extra = [!r.has_update && social ? t('Include your social media figures and screenshots too.') : '', due.late ? '' : due.days === 0 ? t('Due today.') : due.days === 1 ? t('1 day left.') : t('{n} days left.', { n: due.days }), t('Rough figures are fine.')].filter(Boolean).join(' ');
      const action = where === 'business' ? `<button class="primary btn-sm" data-open="business-checkin-modal">${tx('Add update')}</button>` : `<button class="primary btn-sm" data-go-update>${tx('Add update')}</button>`;
      banners.push(`<section class="reminder-banner ${due.late ? 'late' : 'due'}" role="status">${icon('calendar')}<div><strong>${tx(text, vars)}</strong><p>${esc(extra)}</p></div>${action}</section>`);
    }
    if (queried) {
      const action = where === 'business' ? '' : `<button class="secondary btn-sm" data-page="business">${tx('Open My business')}</button>`;
      banners.push(`<section class="reminder-banner late" role="status">${icon('social')}<div><strong>${tx('Your mentor queried {what}.', { what: plural(queried, 'social media update') })}</strong><p>${tx(where === 'business' ? 'Read the note in the Social media table below, then publish that month again with the corrected figure or screenshot.' : 'Read your mentor’s note on My business, then publish that month again with the corrected figure or screenshot.')}</p></div>${action}</section>`);
    }
    return banners.join('');
  }
  async function gradedBanner(r) {
    const total = Number(r?.unread?.assessment_graded || 0); if (!total) return '';
    const alerts = await rows('m_notifications', 'id,entity_id,body,created_at', q => q.eq('kind', 'assessment_graded').is('read_at', null).order('created_at', { ascending: false }).limit(5)).catch(() => []);
    if (!alerts.length) return '';
    return `<section class="reminder-banner info" role="status">${icon('check')}<div><strong>${tx('Your mentor graded {what}.', { what: plural(total, 'assignment') })}</strong><p>${tx('Open each one to see your grade and feedback.')}</p><div class="graded-links">${alerts.map(a => `<button class="text-btn" data-open-graded="${esc(a.entity_id)}">${esc(a.body || t('Assignment'))} ${icon('arrow')}</button>`).join('')}</div></div></section>`;
  }
  // Opening the assessment clears its "graded" alert.
  function markGradedRead(submissions) {
    if (!Number(state.reminders?.unread?.assessment_graded) || !submissions.length) return;
    state.client.from('m_notifications').update({ read_at: new Date().toISOString() }).eq('kind', 'assessment_graded').is('read_at', null).in('entity_id', submissions.map(s => s.id))
      .then(async ({ error }) => { if (!error) { await state.reminderLoad; refreshBadges(); } });
  }
  async function openGraded(submissionId) {
    const [submission] = await rows('m_assessment_submissions', 'id,assessment_id', q => q.eq('id', submissionId));
    const [assessment] = submission ? await rows('m_assessments', 'id,module_id', q => q.eq('id', submission.assessment_id)) : [];
    const [module] = assessment ? await rows('m_modules', 'id,course_id', q => q.eq('id', assessment.module_id)) : [];
    if (!module) { await state.client.from('m_notifications').update({ read_at: new Date().toISOString() }).eq('entity_id', submissionId).is('read_at', null); toast(t('That assignment is no longer available.')); await loadPage(); return; }
    setNav(false); state.page = 'learning'; resetDetails(); state.courseId = module.course_id; state.assessmentId = assessment.id; await loadPage();
  }

  async function myCourses() {
    const [courses, reminders] = await Promise.all([rows('m_courses', 'id,title,description', q => q.eq('active', true).order('title')), state.reminderLoad]);
    const [outlines, graded] = await Promise.all([Promise.all(courses.map(course => rpc('m_course_outline', { target_course: course.id }).then(v => v || []))), gradedBanner(reminders)]);
    const tiles = courses.map((course, index) => {
      const outline = outlines[index]; const stats = learningStats(outline); const next = nextItem(outline); const moduleCount = groupModules(outline).length;
      const status = !outline.length ? 'Coming soon' : stats.percent === 100 ? 'Completed' : stats.done ? 'In progress' : 'Not started';
      const action = !outline.length ? 'Content coming soon' : stats.percent === 100 ? 'Review course' : stats.done ? 'Resume' : 'Start course';
      return `<article class="course-tile"><div class="course-tile-cover"><span class="pill ${stats.percent === 100 ? '' : stats.done ? 'blue' : 'gray'}">${tx(status)}</span>${icon('learning')}</div><div class="course-tile-body"><h2>${esc(course.title)}</h2><p>${esc(course.description || t('Your learning course'))}</p><div class="progress" role="progressbar" aria-label="${tx('Course progress')}" aria-valuenow="${stats.percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${stats.percent}%"></i></div>${outline.length ? `<div class="course-tile-meta"><span>${t('{percent} complete', { percent: `<b>${stats.percent}%</b>` })}</span><span>${esc(plural(moduleCount, 'module'))} · ${esc(plural(stats.total, 'item'))}</span><span>${esc(plural(stats.points, 'point'))}</span></div>` : `<small class="course-next">${tx('Your programme team is still adding content.')}</small>`}${next ? `<small class="course-next">${t('Up next: {title}', { title: `<b>${esc(next.title)}</b>` })}</small>` : ''}<div class="course-tile-actions"><button class="primary" data-resume-course="${course.id}" ${outline.length ? '' : 'disabled'}>${tx(action)}</button><button class="secondary" data-open-course="${course.id}">${tx('Course home')}</button></div></div></article>`;
    }).join('');
    return `${head(t('My learning'), t('Courses assigned to your cohort. Finish each item to unlock the next one.'), t('PARTICIPANT WORKSPACE'))}${reminderBanners(reminders, 'learning')}${graded}${tiles ? `<div class="course-tiles">${tiles}</div>` : `<section class="card">${empty(t('No course assigned yet'), t('Your administrator grants course access to your cohort.'), 'learning')}</section>`}`;
  }

  async function coursePlayer() {
    const [courseRows, outlineRows] = await Promise.all([rows('m_courses', 'id,title,description', q => q.eq('id', state.courseId).eq('active', true)), rpc('m_course_outline', { target_course: state.courseId })]);
    const course = courseRows[0]; if (!course) { state.courseId = null; throw new Error(t('This course is not assigned to your cohort.')); }
    const outline = outlineRows || [];
    if (state.resume) { state.resume = false; openItem(nextItem(outline) || outline[0]); syncRoute(); }
    let current = state.assessmentId ? outline.find(v => isAssessment(v) && v.item_id === state.assessmentId) : state.itemId ? outline.find(v => !isAssessment(v) && v.item_id === state.itemId) : null;
    if ((state.assessmentId || state.itemId) && !current) { openItem(null); current = null; syncRoute(); }
    if (state.quiz) {
      if (current && isAssessment(current) && !current.locked && (current.has_open_attempt || state.attempt?.assessmentId === current.item_id)) return quizMode(current);
      state.quiz = false; state.attempt = null; syncRoute();
    }
    let main;
    if (!current) main = courseHome(course, outline);
    else if (current.locked) main = lockedItem(outline, current);
    else if (isAssessment(current)) main = await assessmentCover(outline, current);
    else main = await resourceView(outline, current);
    return `<div class="player ${state.outlineOpen ? '' : 'outline-closed'}">${outlinePanel(course, outline, current)}<section class="player-main" aria-label="${tx('Course content')}"><div class="player-toolbar"><button class="secondary btn-sm" id="toggle-outline" aria-expanded="${state.outlineOpen}" aria-controls="course-outline">${icon('outline')}<span>${tx(state.outlineOpen ? 'Hide outline' : 'Course outline')}</span></button><nav class="player-crumbs" aria-label="${tx('Breadcrumb')}"><button class="text-btn" id="back-my-courses">${tx('My learning')}</button><span aria-hidden="true">/</span><button class="text-btn" data-course-home>${esc(course.title)}</button>${current ? `<span aria-hidden="true">/</span><b>${esc(current.module_title)}</b>` : ''}</nav></div>${main}</section></div>`;
  }

  function outlinePanel(course, outline, current) {
    const stats = learningStats(outline); const goal = Math.min(stats.doneToday, DAILY_GOAL); const goalPercent = Math.round(goal / DAILY_GOAL * 100);
    const modules = groupModules(outline).map(module => {
      const doneCount = module.items.filter(v => v.done).length; const collapsed = state.collapsedModules.has(module.id) && !module.items.includes(current);
      return `<section class="outline-module"><button class="outline-module-head" data-toggle-outline-module="${module.id}" aria-expanded="${!collapsed}"><span><small>${tx('Module {n}', { n: module.number })}</small><b>${esc(module.title)}</b></span><span class="outline-count ${module.completed ? 'done' : ''}">${module.completed ? icon('check') : module.locked ? icon('lock') : `${doneCount}/${module.items.length}`}</span></button><ol ${collapsed ? 'hidden' : ''}>${module.items.map(item => outlineItem(item, current)).join('')}</ol></section>`;
    }).join('');
    return `<aside class="outline" id="course-outline" aria-label="${tx('Course outline')}"><div class="outline-head"><h2>${esc(course.title)}</h2><button class="icon-btn" id="close-outline" aria-label="${tx('Hide course outline')}">×</button></div><div class="goal-card"><div class="goal-top"><b>${tx("Today's goal · {done}/{goal} items", { done: goal, goal: DAILY_GOAL })}</b><span class="goal-flag" aria-hidden="true">${icon('target')}</span></div><div class="progress"><i style="width:${goalPercent}%"></i></div><p>${goal >= DAILY_GOAL ? tx('Goal reached. Great work today!') : tx('Complete {n} items today to stay at a good pace.', { n: DAILY_GOAL })}</p></div><div class="points-card"><span class="points-badge" aria-hidden="true">${icon('star')}</span><div><b>${tx('{n} points today', { n: stats.pointsToday })}</b><small>${tx('{points} earned in this course · {percent}% complete', { points: stats.points, percent: stats.percent })}</small></div></div><nav class="outline-modules" aria-label="${tx('Course items')}">${modules || `<p class="muted">${tx('No published modules yet.')}</p>`}</nav></aside>`;
  }

  function outlineItem(item, current) {
    const isCurrent = current && itemKey(item) === itemKey(current);
    const notPassed = isAssessment(item) && item.done && !itemPassed(item);
    const status = item.awaiting_review ? `<span class="item-status pending" title="${tx('Submitted, awaiting mentor review')}"></span>` : notPassed ? `<span class="item-status attention" title="${tx('Submitted, not passed yet')}">!</span>` : item.done ? `<span class="item-status done" title="${tx('Completed')}">${icon('check')}</span>` : item.locked ? `<span class="item-status locked" title="${tx('Locked')}">${icon('lock')}</span>` : '<span class="item-status open"></span>';
    const state_ = t(item.awaiting_review ? 'Submitted, awaiting review' : notPassed ? 'Submitted, not passed yet' : item.done ? 'Completed' : item.locked ? 'Locked' : 'Not started');
    return `<li><button class="outline-item ${isCurrent ? 'current' : ''} ${item.locked ? 'locked' : ''}" data-open-item="${itemKey(item)}" ${isCurrent ? 'aria-current="page"' : ''} aria-label="${esc(`${item.title}, ${itemMeta(item)}, ${state_}`)}">${status}<span><b>${esc(item.title)}</b><small>${esc(itemMeta(item))}${item.required ? '' : ` • ${tx('Optional')}`}</small></span></button></li>`;
  }

  function courseHome(course, outline) {
    const stats = learningStats(outline); const next = nextItem(outline);
    const cta = next ? `<button class="primary" data-open-item="${itemKey(next)}">${tx(stats.done ? 'Resume' : 'Start course')} ${icon('arrow')}</button><small class="hero-next">${t('Up next: {title}', { title: `<b>${esc(next.title)}</b>` })} · ${esc(itemMeta(next))}</small>` : outline.length ? `<span class="pill">${icon('check')} ${tx('Course complete')}</span>` : '';
    const modules = groupModules(outline).map(module => {
      const done = module.items.filter(v => v.done).length; const percent = Math.round(done / module.items.length * 100); const target = module.items.find(v => !v.done && !v.locked) || module.items[0];
      const types = ['video', 'reading', 'workbook'].map(type => [type, module.items.filter(v => v.item_type === type).length]).filter(v => v[1]).map(([type, n]) => plural(n, typeLabels[type].toLowerCase())); const quizzes = module.items.filter(isAssessment).length; if (quizzes) types.push(plural(quizzes, 'assessment'));
      return `<article class="home-module ${module.locked ? 'locked' : ''}"><div class="home-module-number">${module.completed ? icon('check') : module.locked ? icon('lock') : module.number}</div><div class="home-module-body"><small>${tx('MODULE {n}', { n: module.number })}</small><h2>${esc(module.title)}</h2>${module.description ? `<p>${esc(module.description)}</p>` : ''}<span class="home-module-types">${esc(types.join(' · '))}</span><div class="progress"><i style="width:${percent}%"></i></div><small>${tx('{done} of {total} items complete', { done, total: module.items.length })}</small></div><button class="secondary btn-sm" data-open-item="${itemKey(target)}">${tx(module.locked ? 'Preview' : module.completed ? 'Review' : done ? 'Continue' : 'Open')}</button></article>`;
    }).join('');
    return `<section class="course-hero"><div><div class="eyebrow">${tx('COURSE HOME')}</div><h1>${esc(course.title)}</h1>${course.description ? `<p>${esc(course.description)}</p>` : ''}<div class="hero-actions">${cta}</div></div><div class="hero-progress"><div class="ring" style="--p:${stats.percent}" role="img" aria-label="${tx('{percent}% complete', { percent: stats.percent })}"><b>${stats.percent}%</b><small>${tx('complete')}</small></div><small>${tx('{done} of {total} items', { done: stats.done, total: stats.total })}</small></div></section>${modules ? `<div class="home-modules">${modules}</div>` : `<section class="card">${empty(t('No published modules yet'), t('Your programme team is still preparing this course.'), 'learning')}</section>`}`;
  }

  function lockedItem(outline, item) {
    const blocker = blockerFor(outline, item);
    const reason = !blocker ? t('It unlocks once the earlier required items in this course are finished.') : blocker.awaiting_review ? t('Your mentor is reviewing “{title}”. This unlocks when it is graded as a pass.', { title: blocker.title }) : t('Finish “{title}” first. Each required item unlocks the next one.', { title: blocker.title });
    return `<section class="locked-panel"><span class="locked-icon">${icon('lock')}</span><small>${esc(itemTypeLabel(item))} · ${tx('Module {n}', { n: item.module_number })}</small><h1>${esc(item.title)}</h1><p>${esc(reason)}</p>${blocker && !blocker.awaiting_review ? `<button class="primary" data-open-item="${itemKey(blocker)}">${tx('Go to {title}', { title: blocker.title })} ${icon('arrow')}</button>` : ''}</section>`;
  }

  function nextButton(outline, item) {
    const next = outline[outline.indexOf(item) + 1]; const completeFirst = !isAssessment(item) && !item.done ? item.item_id : '';
    return next ? `<button class="primary" data-next-item="${itemKey(next)}" data-complete-first="${completeFirst}">${tx('Go to next item')} ${icon('arrow')}</button>` : `<button class="primary" data-finish-course data-complete-first="${completeFirst}">${tx('Finish course')} ${icon('arrow')}</button>`;
  }

  async function resourceView(outline, item) {
    const [resourceRows, notes] = await Promise.all([rows('m_module_resources', 'id,title,kind,content,external_url,transcript,files,duration_minutes,points,required', q => q.eq('id', item.item_id)), rows('m_private_notes', 'note,updated_at', q => q.eq('participant_id', state.participantId).eq('resource_id', item.item_id))]);
    const resource = resourceRows[0]; if (!resource) throw new Error(t('This learning item is unavailable.'));
    const previous = outline[outline.indexOf(item) - 1]; const files = Array.isArray(resource.files) ? resource.files : [];
    const link = resource.external_url ? safeUrl(resource.external_url) : null;
    let media;
    if (resource.kind === 'video') { const embed = link ? videoEmbed(link) : null; media = embed ? `<div class="video-stage">${embed}</div>` : `<div class="video-stage link-only">${icon('video')}<p>${tx('This video plays on its host website.')}</p>${link ? `<a class="primary" href="${esc(link)}" target="_blank" rel="noopener">${tx('Open video')} ↗</a>` : ''}</div>`; }
    else if (resource.kind === 'reading') media = `<article class="reading-body">${formatText(resource.content)}</article>`;
    else media = `<div class="workbook-stage"><span class="workbook-icon">${icon('workbook')}</span><div><h2>${tx('Workbook')}</h2><p>${tx('Open the workbook, complete it, then mark this item as completed.')}</p>${link ? `<a class="primary" href="${esc(link)}" target="_blank" rel="noopener">${tx('Open workbook')} ↗</a>` : ''}</div></div>`;
    if (!state.rail || (state.rail === 'transcript' && resource.kind !== 'video')) state.rail = null;
    const tools = [['transcript', t('Transcript'), resource.kind === 'video'], ['notes', t('Notes'), true], ['files', t('Files'), true]].filter(v => v[2]);
    const fileList = [...(resource.kind === 'workbook' && link ? [{ label: t('Workbook'), url: link }] : []), ...files];
    const panels = { transcript: resource.transcript ? `<div class="transcript">${formatText(resource.transcript)}</div>` : `<p class="muted">${tx('No transcript has been added for this video yet.')}</p>`, notes: `<form class="note-form" data-resource="${resource.id}"><label class="field">${tx('Private notes')}<textarea name="note" rows="12" placeholder="${tx('Only you can see these notes')}">${esc(notes[0]?.note || '')}</textarea></label><div class="form-error" role="alert" hidden></div><div class="note-actions"><small>${notes[0]?.updated_at ? tx('Last saved {when}', { when: dateTimeLabel(notes[0].updated_at) }) : tx('Not saved yet')}</small><button class="primary btn-sm" type="submit">${tx('Save note')}</button></div></form>`, files: fileList.length ? `<ul class="file-list">${fileList.map(file => `<li><a href="${esc(safeUrl(file.url))}" target="_blank" rel="noopener">${icon('files')}<span>${esc(file.label || hostLabel(file.url))}<small>${esc(hostLabel(file.url))}</small></span><b aria-hidden="true">↗</b></a></li>`).join('')}</ul>` : `<p class="muted">${tx('No files are attached to this item.')}</p>` };
    const panelHtml = tools.map(([id, label]) => `<aside class="item-panel" data-rail-panel="${id}" aria-label="${esc(label)}" tabindex="-1" ${state.rail === id ? '' : 'hidden'}><div class="item-panel-head"><h2>${esc(label)}</h2><button class="icon-btn" data-rail="${id}" aria-label="${tx('Close {panel}', { panel: label.toLowerCase() })}">×</button></div>${panels[id]}</aside>`).join('');
    const rail = `<div class="item-rail" role="toolbar" aria-label="${tx('Item tools')}">${tools.map(([id, label]) => `<button data-rail="${id}" class="${state.rail === id ? 'active' : ''}" aria-pressed="${state.rail === id}">${icon(id)}<span>${esc(label)}</span>${id === 'files' && fileList.length ? `<i>${fileList.length}</i>` : ''}</button>`).join('')}</div>`;
    const status = item.done ? `<span class="pill">${icon('check')} ${tx('Completed')}</span>` : `<button class="secondary btn-sm" data-complete-item="${resource.id}">${tx('Mark as completed')}</button>`;
    const titleRow = `<div class="item-title-row"><div><h1>${esc(resource.title)}</h1><span class="xp-chip">${esc(plural(resource.points, 'point'))} • ${esc(itemTypeLabel(item))}${resource.duration_minutes ? ` • ${tx('{n} min', { n: resource.duration_minutes })}` : ''}${resource.required ? '' : ` • ${tx('Optional')}`}</span></div><div class="item-title-actions">${status}<button class="text-btn" data-rail="notes">${icon('notes')} ${tx('Save note')}</button></div></div>`;
    return `<div class="item-layout ${state.rail ? 'with-panel' : ''} kind-${resource.kind}"><div class="item-main">${resource.kind === 'reading' ? titleRow + media : media + titleRow}<div class="item-footer">${previous ? `<button class="secondary" data-open-item="${itemKey(previous)}">← ${tx('Previous')}</button>` : '<span></span>'}${nextButton(outline, item)}</div></div>${panelHtml}${rail}</div>`;
  }

  async function assessmentCover(outline, item) {
    const [assessmentRows, submissions] = await Promise.all([rows('m_assessments', 'id,title,description,grading_mode,pass_mark,max_attempts,time_limit_minutes,due_at,points', q => q.eq('id', item.item_id)), rows('m_assessment_submissions', 'id,status,final_score,passed,feedback,submitted_at,graded_at', q => q.eq('assessment_id', item.item_id).eq('participant_id', state.participantId).order('submitted_at', { ascending: false }))]);
    const assessment = assessmentRows[0]; if (!assessment) throw new Error(t('This assessment is unavailable.'));
    markGradedRead(submissions);
    const used = Number(item.attempts_used || 0); const left = assessment.max_attempts == null ? null : Math.max(0, assessment.max_attempts - used);
    const ready = Number(item.question_count) > 0; const canAttempt = ready && !item.awaiting_review && (left == null || left > 0);
    const best = item.best_score == null ? null : Number(item.best_score); const passMark = Number(assessment.pass_mark); const passed = best != null && best >= passMark; const carryOn = outline[outline.indexOf(item) + 1] ? `<p>${tx('You can carry on with the next item while your mentor reviews it.')}</p>` : '';
    const overdue = assessment.due_at && new Date(assessment.due_at) < new Date() && !item.done;
    const minutesLeft = item.open_attempt_deadline ? Math.max(0, Math.ceil((new Date(item.open_attempt_deadline) - Date.now()) / 60000)) : null;
    const startLabel = used ? 'Try again' : assessment.grading_mode === 'mentor' ? 'Start assignment' : 'Start';
    let actions = '';
    if (item.has_open_attempt) actions = `<button class="primary" data-start-assessment="${assessment.id}">${tx('Resume attempt')}</button>${minutesLeft != null ? `<small class="hero-next">${tx('{time} left on the timer', { time: plural(minutesLeft, 'minute') })}</small>` : ''}`;
    else if (item.done) actions = `${nextButton(outline, item)}${canAttempt ? `<button class="text-btn" data-start-assessment="${assessment.id}">${tx('Try again')}</button>` : ''}`;
    else if (canAttempt) actions = `<button class="primary" data-start-assessment="${assessment.id}">${tx(startLabel)}</button>`;
    let tone = ''; let status;
    if (!ready) status = `<strong>${tx('Not ready yet')}</strong><p>${tx('Your programme team is still adding questions.')}</p>`;
    else if (item.awaiting_review) { tone = 'pending'; status = `<strong>${tx('Submitted for review')}</strong><p>${tx('Your mentor has been notified. Your grade will appear here once it is marked.')}</p>${carryOn}`; }
    else if (passed) { tone = 'passed'; status = `<strong>${tx('You passed!')}</strong><p>${tx('To pass you need at least {mark}%.', { mark: passMark })}</p><div class="status-score"><b>${best ?? passMark}%</b>${submissions.length ? `<a class="secondary btn-sm" href="#attempt-history">${tx('View feedback')}</a>` : ''}</div>${item.done_at ? `<small>${tx('Passed {when}', { when: dateTimeLabel(item.done_at) })}</small>` : ''}`; }
    else if (best != null) { tone = 'failed'; status = `<strong>${tx('Not passed yet')}</strong><p>${tx('To pass you need at least {mark}%. Your best grade so far is {best}%.', { mark: passMark, best })}</p>${item.done ? `<p>${tx('You can still continue the course. Your mentor’s feedback is below.')}</p>` : ''}${left === 0 ? `<p><b>${tx('No attempts left.')}</b> ${tx('Contact your mentor for help.')}</p>` : ''}`; }
    else status = `<strong>${tx('Not started')}</strong><p>${tx('To pass you need at least {mark}%. Only your best grade counts.', { mark: passMark })}</p>`;
    const expect = [
      [icon('calendar'), assessment.due_at ? `${tx('Due {when}', { when: dateTimeLabel(assessment.due_at) })}${overdue ? ` <span class="pill red">${tx('Past due')}</span>` : ''}` : tx('No due date')],
      [icon('repeat'), assessment.max_attempts == null ? tx('Unlimited attempts') : tx('{attempts} · {left} left', { attempts: plural(assessment.max_attempts, 'attempt'), left })],
      [icon('clock'), assessment.time_limit_minutes ? tx('{n} min per attempt', { n: assessment.time_limit_minutes }) : tx('No time limit')],
      [icon('test'), esc(plural(item.question_count || 0, 'question'))],
      [icon('star'), tx('{points} when you pass', { points: plural(assessment.points, 'point') })]
    ].map(([ico, text]) => `<li>${ico}<span>${text}</span></li>`).join('');
    const history = submissions.length ? `<section class="card attempt-history" id="attempt-history"><div class="card-head"><div><h2>${tx('Your attempts')}</h2><p>${tx('Your best grade counts towards your progress.')}</p></div></div><div class="table-wrap"><table><thead><tr><th>${tx('Attempt')}</th><th>${tx('Submitted')}</th><th>${tx('Grade')}</th><th>${tx('Result')}</th><th>${tx('Feedback')}</th></tr></thead><tbody>${submissions.map((s, i) => `<tr><td>${submissions.length - i}</td><td>${esc(dateTimeLabel(s.submitted_at))}</td><td>${s.final_score == null ? '—' : `${Number(s.final_score)}%`}</td><td><span class="pill ${s.status === 'submitted' ? 'amber' : s.passed ? '' : 'red'}">${tx(s.status === 'submitted' ? 'Awaiting review' : s.passed ? 'Passed' : 'Not passed')}</span></td><td>${esc(s.feedback || '—')}</td></tr>`).join('')}</tbody></table></div></section>` : '';
    return `<div class="quiz-cover"><section class="quiz-hero"><div><small>${esc(itemTypeLabel(item))}</small><h1>${esc(assessment.title)}</h1>${assessment.description ? `<p>${esc(assessment.description)}</p>` : ''}<div class="hero-actions">${actions}</div></div><div class="quiz-art" aria-hidden="true">${icon('test')}</div></section><div class="quiz-cover-body"><div class="quiz-status ${tone}">${status}</div><div class="quiz-expect"><h3>${tx('What to expect')}</h3><ul>${expect}</ul></div></div>${history}</div>`;
  }

  // Focused quiz mode: no navigation, a countdown for timed attempts, answers kept in this browser until submitted.
  function draftKey(attemptId) { return `ekelas-quiz-${attemptId}`; }
  function loadDraft(attemptId) { try { return JSON.parse(localStorage.getItem(draftKey(attemptId)) || '{}'); } catch { return {}; } }
  function saveDraft(form) { try { localStorage.setItem(draftKey(form.dataset.attempt), JSON.stringify(collectAnswers(form))); } catch { /* storage unavailable: answers stay on screen */ } }
  function clearDraft(attemptId) { try { localStorage.removeItem(draftKey(attemptId)); } catch { /* ignore */ } }
  function collectAnswers(form) { const formData = new FormData(form); const answers = {}; form.querySelectorAll('[data-question-id]').forEach(fieldset => { const id = fieldset.dataset.questionId; const name = `q_${id}`; answers[id] = fieldset.dataset.questionType === 'checkboxes' ? formData.getAll(name) : formData.get(name); }); return answers; }

  async function quizMode(item) {
    if (!state.attempt || state.attempt.assessmentId !== item.item_id) state.attempt = attemptState(await rpc('m_start_assessment', { target_assessment: item.item_id }), item.item_id);
    const [assessmentRows, questions] = await Promise.all([rows('m_assessments', 'id,title,grading_mode,time_limit_minutes,due_at', q => q.eq('id', item.item_id)), rows('m_assessment_questions', 'id,prompt,question_type,options,required,points,sequence_number', q => q.eq('assessment_id', item.item_id).order('sequence_number'))]);
    const assessment = assessmentRows[0]; if (!assessment) throw new Error(t('This assessment is unavailable.'));
    const draft = loadDraft(state.attempt.id);
    const fields = questions.map((question, index) => {
      const saved = draft[question.id]; const name = `q_${question.id}`; const required = question.required ? 'required' : ''; let control;
      if (question.question_type === 'multiple_choice') control = question.options.map(answer => `<label class="answer"><input type="radio" name="${name}" value="${esc(answer)}" ${saved === answer ? 'checked' : ''} ${required}><span>${esc(answer)}</span></label>`).join('');
      else if (question.question_type === 'checkboxes') control = question.options.map(answer => `<label class="answer"><input type="checkbox" name="${name}" value="${esc(answer)}" ${Array.isArray(saved) && saved.includes(answer) ? 'checked' : ''}><span>${esc(answer)}</span></label>`).join('');
      else if (question.question_type === 'long_text') control = `<textarea class="assessment-input" name="${name}" rows="6" ${required}>${esc(saved || '')}</textarea>`;
      else control = `<input class="assessment-input" name="${name}" ${question.question_type === 'file_url' ? `type="url" placeholder="${tx('Paste a shareable file or document link')}"` : ''} value="${esc(saved || '')}" ${required}>`;
      return `<fieldset class="quiz-question" data-question-id="${question.id}" data-question-type="${question.question_type}"><legend><span class="quiz-number">${index + 1}.</span><span class="quiz-prompt">${esc(question.prompt)}${question.required ? ` <b class="required-mark" aria-label="${tx('required')}">*</b>` : ''}</span><span class="points-pill">${esc(plural(Number(question.points), 'point'))}</span></legend><div class="quiz-answers">${control}</div></fieldset>`;
    }).join('');
    const timed = Boolean(state.attempt.deadline);
    return `<div class="quiz-focus"><header class="quiz-bar"><button class="text-btn" id="exit-quiz">← ${tx('Back')}</button><div class="quiz-bar-title"><b>${esc(assessment.title)}</b><small>${esc(itemTypeLabel(item))}${assessment.time_limit_minutes ? ` • ${tx('{n} min', { n: assessment.time_limit_minutes })}` : ''}</small></div><div class="quiz-bar-right">${assessment.due_at ? `<span class="quiz-due"><b>${tx('Due')}</b> ${esc(dateTimeLabel(assessment.due_at))}</span>` : ''}${timed ? `<span class="quiz-timer" id="quiz-timer" role="timer" aria-live="off">${icon('clock')}<b>--:--:--</b> ${tx('remaining')}</span>` : ''}</div></header><div class="quiz-sheet"><div class="notice blue">${tx(timed ? 'If you don’t submit before the timer runs out, your answers are submitted automatically and unanswered questions score zero. Only your best grade counts.' : 'Only your best grade counts. Check your answers, then submit.')}</div><form id="assessment-submit-form" data-assessment="${assessment.id}" data-attempt="${state.attempt.id}">${fields || empty(t('No questions available'), t('This assessment is not ready yet.'), 'grading')}<div class="form-error" role="alert" hidden></div>${questions.length ? `<div class="quiz-submit"><button class="primary" type="submit">${tx('Submit')}</button></div>` : ''}</form></div></div>`;
  }

  function startQuizTimer() {
    clearInterval(state.quizTimer); state.autoSubmitted = false;
    const tick = () => {
      const timer = $('quiz-timer'); if (!timer || !state.attempt?.deadline) { clearInterval(state.quizTimer); return; }
      const seconds = Math.max(0, Math.ceil((state.attempt.deadline - (Date.now() + state.attempt.offset)) / 1000));
      timer.querySelector('b').textContent = [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map(v => String(v).padStart(2, '0')).join(':');
      timer.classList.toggle('warning', seconds <= 60);
      if (seconds === 0 && !state.autoSubmitted) { state.autoSubmitted = true; clearInterval(state.quizTimer); submitQuiz($('assessment-submit-form'), true); }
    };
    tick(); state.quizTimer = setInterval(tick, 1000);
  }

  async function submitQuiz(form, auto = false) {
    if (!form) return; const button = form.querySelector('[type=submit]'); if (button) button.disabled = true; setFormError(form, '');
    try {
      const result = await rpc('m_submit_assessment', { target_assessment: form.dataset.assessment, submitted_answers: collectAnswers(form) });
      clearDraft(form.dataset.attempt); clearInterval(state.quizTimer); state.quiz = false; state.attempt = null;
      toast(auto ? t('Time is up. Your answers were submitted.') : result.status === 'submitted' ? t('Submitted. Your mentor has been notified.') : `${t('Graded: {score}%.', { score: Number(result.final_score) })} ${t(result.passed ? 'You passed!' : 'Not passed yet.')}`);
      await loadPage();
    } catch (error) { setFormError(form, error.message || t('Submission failed. Try again.')); if (button) button.disabled = false; }
  }

  function setRail(id) {
    const layout = document.querySelector('.item-layout'); if (!layout) return;
    state.rail = state.rail === id ? null : id;
    layout.classList.toggle('with-panel', Boolean(state.rail));
    layout.querySelectorAll('[data-rail-panel]').forEach(panel => { panel.hidden = panel.dataset.railPanel !== state.rail; });
    layout.querySelectorAll('.item-rail [data-rail]').forEach(button => { const active = button.dataset.rail === state.rail; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
    if (state.rail) { const panel = layout.querySelector(`[data-rail-panel="${state.rail}"]`); (panel?.querySelector('textarea') || panel)?.focus({ preventScroll: true }); }
  }
  function setOutline(open) {
    state.outlineOpen = open; const player = document.querySelector('.player'); if (!player) return;
    player.classList.toggle('outline-closed', !open); const toggle = $('toggle-outline');
    if (toggle) { toggle.setAttribute('aria-expanded', String(open)); toggle.querySelector('span').textContent = t(open ? 'Hide outline' : 'Course outline'); }
  }
  async function completeResource(resourceId) {
    const { error } = await state.client.from('m_resource_progress').upsert({ participant_id: state.participantId, resource_id: resourceId }, { onConflict: 'participant_id,resource_id', ignoreDuplicates: true });
    if (error) throw error;
  }
  async function goToItem(key) {
    const [kind, id] = key.split(':'); state.itemId = kind === 'resource' ? id : null; state.assessmentId = kind === 'assessment' ? id : null; state.quiz = false;
    if (window.matchMedia('(max-width: 900px)').matches) state.outlineOpen = false;
    await loadPage(); document.querySelector('.player-main')?.scrollIntoView({ block: 'start' }); window.scrollTo({ top: 0 });
  }

  async function grading() {
    const [submissions, assessments, participants, notifications] = await Promise.all([rows('m_assessment_submissions', '*', q => q.order('submitted_at', { ascending: false })), rows('m_assessments', 'id,title,pass_mark,module_id'), rows('m_participants', 'id,full_name,business_name,mentor_user_id'), rows('m_notifications', '*', q => q.order('created_at', { ascending: false }))]);
    if (state.submissionId) return gradingDetail(submissions, assessments, participants, notifications);
    const assessmentMap = new Map(assessments.map(v => [v.id, v])); const participantMap = new Map(participants.map(v => [v.id, v])); const pending = submissions.filter(v => v.status === 'submitted'); const unread = notifications.filter(v => !v.read_at && v.kind === 'assignment_submitted').length;
    return `${head('Assignments', 'Review participant work that requires mentor judgement. Automatic tests bypass this queue.', 'GRADING WORKSPACE')}<div class="stats compact-stats">${stat('Awaiting grading', pending.length, 'Manual submissions')}${stat('Unread alerts', unread, 'Assignment notifications')}${stat('Graded submissions', submissions.filter(v => v.status === 'graded').length, 'Visible history')}${stat('Participants', new Set(submissions.map(v => v.participant_id)).size, 'With submissions')}</div><section class="card"><div class="card-head"><div><h2>Submission queue</h2><p>Newest work appears first.</p></div></div>${submissions.length ? `<div class="table-wrap"><table><thead><tr><th>Participant</th><th>Assessment</th><th>Submitted</th><th>Status</th><th></th></tr></thead><tbody>${submissions.map(v => { const participant = participantMap.get(v.participant_id); const assessment = assessmentMap.get(v.assessment_id); return `<tr><td><strong>${esc(participant?.full_name || 'Participant')}</strong><small>${esc(participant?.business_name || '')}</small></td><td>${esc(assessment?.title || 'Assessment')}</td><td>${esc(dateLabel(v.submitted_at))}</td><td><span class="pill ${v.status === 'submitted' ? 'amber' : v.passed ? '' : 'gray'}">${v.status === 'submitted' ? 'Needs grading' : `${v.final_score}%`}</span></td><td><button class="secondary btn-sm" data-open-submission="${v.id}">${v.status === 'submitted' ? 'Grade' : 'Review'}</button></td></tr>`; }).join('')}</tbody></table></div>` : empty('No submissions yet', 'Mentor-graded work will appear here automatically.', 'grading')}</section>`;
  }

  async function gradingDetail(submissions, assessments, participants, notifications) {
    const submission = submissions.find(v => v.id === state.submissionId); if (!submission) { state.submissionId = null; throw new Error('Submission not found.'); }
    const assessment = assessments.find(v => v.id === submission.assessment_id); const participant = participants.find(v => v.id === submission.participant_id); const questions = await rows('m_assessment_questions', '*', q => q.eq('assessment_id', submission.assessment_id).order('sequence_number'));
    const answers = questions.map((question, index) => { const value = submission.answers?.[question.id]; const shown = Array.isArray(value) ? value.join(', ') : value || 'No answer'; return `<article class="review-answer"><span>${index + 1}</span><div><small>${esc(typeLabels[question.question_type])}</small><h3>${esc(question.prompt)}</h3><div>${esc(shown)}</div></div></article>`; }).join('');
    const form = submission.status === 'submitted' ? `<form id="grade-submission-form" class="card grading-panel" data-submission="${submission.id}"><h2>Mentor grade</h2><p>Use a final percentage score across the full assignment.</p><div class="form-grid"><label class="field">Final score (%)<input type="number" name="grade_score" min="0" max="100" step="0.01" required></label><label class="field full">Feedback<textarea name="grade_feedback" required></textarea></label></div><div class="form-error" role="alert" hidden></div><div class="form-actions"><button class="primary" type="submit">Publish grade</button></div></form>` : `<section class="card grading-panel"><span class="pill">Graded</span><h2>${submission.final_score}% · ${submission.passed ? 'Passed' : 'Not passed'}</h2><p>${esc(submission.feedback || 'No feedback provided.')}</p></section>`;
    const related = notifications.filter(v => v.entity_id === submission.id && !v.read_at); if (related.length) state.client.from('m_notifications').update({ read_at: new Date().toISOString() }).in('id', related.map(v => v.id)).then(() => {});
    return `${head(assessment?.title || 'Assignment submission', `${participant?.full_name || 'Participant'} · Submitted ${dateLabel(submission.submitted_at)}`, 'SUBMISSION REVIEW', '<button class="secondary" id="back-grading">Back to queue</button>')}<div class="grading-layout"><section class="card"><div class="card-head"><div><h2>Participant responses</h2><p>Review each answer and any submitted link.</p></div></div><div class="review-list">${answers}</div></section>${form}</div>`;
  }

  function businessTable(records) {
    const who = { participant: 'Participant', mentor: 'Mentor', admin: 'Admin' };
    return `<div class="table-wrap"><table><thead><tr><th>${tx('Month')}</th><th>${tx('Sales')}</th><th>${tx('Costs')}</th><th>${tx('Net profit')}</th><th>${tx('Customers')}</th><th>${tx('Online orders')}</th><th>${tx('Entered by')}</th></tr></thead><tbody>${records.map(v => { const role = v.entered_role || 'participant'; return `<tr><td>${esc(monthLabel(v.reporting_month))}</td><td>${money(v.sales)}</td><td>${money(v.operating_costs)}</td><td><strong>${money(v.net_profit ?? Number(v.sales) - Number(v.operating_costs))}</strong></td><td>${esc(v.customer_count ?? '—')}</td><td>${v.online_sales == null ? '—' : money(v.online_sales)}</td><td><span class="pill ${role !== 'participant' ? 'blue' : 'gray'}">${tx(who[role] || role)}</span></td></tr>`; }).join('')}</tbody></table></div>`;
  }
  async function business() {
    const [records, profiles, social, reminders] = await Promise.all([rows('m_business_checkins', '*', q => q.eq('participant_id', state.participantId).order('reporting_month', { ascending: false }).limit(24)), rows('m_participants', '*', q => q.eq('id', state.participantId)), socialData(state.participantId), state.reminderLoad]); const profile = profiles[0];
    // Without migration 011 the reminder summary is missing; the query banner still works from the page's own data.
    const banners = reminderBanners(reminders || { queried: social.snapshots.filter(s => s.status === 'queried').length }, 'business');
    const latest = records[0]; const latestProfit = latest ? Number(latest.net_profit ?? Number(latest.sales) - Number(latest.operating_costs)) : 0; const baseline = Number(profile?.baseline_profit || 0); const growth = baseline ? Math.round((latestProfit - baseline) / Math.abs(baseline) * 100) : 0; const best = records.length ? Math.max(...records.map(v => Number(v.net_profit ?? Number(v.sales) - Number(v.operating_costs)))) : 0;
    const form = monthlyFields(profile, records[0], social.accounts);
    const trend = records.slice().reverse().map(v => { const profit = Number(v.net_profit ?? Number(v.sales) - Number(v.operating_costs)); const max = Math.max(1, ...records.map(r => Math.abs(Number(r.net_profit ?? Number(r.sales) - Number(r.operating_costs))))); return `<div class="profit-bar"><span>${esc(shortMonth(v.reporting_month))}</span><div><i class="${profit < 0 ? 'negative' : ''}" style="height:${Math.max(4, Math.round(Math.abs(profit) / max * 100))}%"></i></div><b>${money(profit)}</b></div>`; }).join('');
    return `${head(t('My business'), t('Publish monthly performance and track progress against your baseline.'), t('BUSINESS MONITORING'), `<button class="primary" data-open="business-checkin-modal">+ ${tx('Publish monthly update')}</button>`)}${banners}<div class="stats compact-stats">${stat(t('Baseline profit'), money(baseline), profile?.baseline_month ? monthLabel(profile.baseline_month) : t('Profile baseline'))}${stat(t('Latest profit'), latest ? money(latestProfit) : '—', latest ? monthLabel(latest.reporting_month) : t('No update yet'))}${stat(t('Profit growth'), latest && baseline ? `${growth >= 0 ? '+' : ''}${growth}%` : '—', t('Versus baseline'))}${stat(t('Best recorded month'), records.length ? money(best) : '—', plural(records.length, 'published month'))}</div>${records.length ? `<section class="card section-gap"><div class="card-head"><div><h2>${tx('Profit trend')}</h2><p>${tx('Monthly net profit published by you')}</p></div></div><div class="profit-chart">${trend}</div></section><section class="card"><div class="card-head"><div><h2>${tx('Monthly records')}</h2><p>${tx('You may update an existing month by publishing it again.')}</p></div></div>${businessTable(records)}</section>` : `<section class="card">${empty(t('Publish your first monthly update'), t('Use your baseline as the starting point and add one record each month.'), 'business')}</section>`}<section class="card section-gap"><div class="card-head"><div><h2>${tx('Social media')}</h2><p>${tx("Your monthly social media figures and your mentor's checks")}</p></div></div>${socialHistory(social)}</section>${modal('business-checkin-modal', t('Publish monthly business update'), t('Rough figures are fine. They feed your progress and authorised programme reports.'), form, t('Publish update'))}`;
  }

  async function attendance() {
    if (state.sessionId) return register(state.sessionId);
    const [sessions, cohorts] = await Promise.all([rows('m_attendance_sessions', '*', q => q.order('session_date', { ascending: false })), rows('m_cohorts', 'id,name,state', q => q.order('name'))]); const cohortMap = new Map(cohorts.map(v => [v.id, v.name]));
    const form = `<div class="form-grid"><label class="field">Cohort<select name="cohort_id" required><option value="">Select cohort</option>${cohorts.map(v => opt(v.id, v.name)).join('')}</select></label><label class="field">Meeting number<input type="number" name="meeting_number" min="1" required></label><label class="field full">Class title<input name="title" required></label><label class="field">Date<input type="date" name="session_date" required></label><label class="field">Start time<input type="time" name="starts_at"></label><label class="field">Delivery<select name="delivery_mode"><option value="physical">Physical</option><option value="zoom">Zoom</option><option value="teams">Microsoft Teams</option><option value="other">Other</option></select></label><label class="field">Location<input name="location"></label><label class="field full">Meeting link<input type="url" name="join_url" placeholder="https://"></label></div>`;
    return `${head('Live attendance', 'Select a cohort and mark each participant during the class.', 'ATTENDANCE', cohorts.length ? `<button class="primary" data-open="session-modal">${icon('plus')} New class register</button>` : '')}<section class="card">${sessions.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Cohort</th><th>Session</th><th>Delivery</th><th>Status</th><th></th></tr></thead><tbody>${sessions.map(v => `<tr><td>${esc(v.session_date)}</td><td>${esc(cohortMap.get(v.cohort_id) || 'Cohort')}</td><td><strong>${esc(v.title)}</strong><small>Meeting ${v.meeting_number}</small></td><td>${esc(v.delivery_mode)}</td><td><span class="pill ${v.finalized ? '' : 'amber'}">${v.finalized ? 'Finalized' : 'Open'}</span></td><td><button class="secondary btn-sm" data-register="${v.id}">Open register</button></td></tr>`).join('')}</tbody></table></div>` : empty('No class registers', 'Create one when a live class is scheduled.', 'attendance')}</section>${modal('session-modal', 'New class register', 'The session can be physical or hosted externally.', form, 'Create register')}`;
  }
  async function register(id) {
    const sessions = await rows('m_attendance_sessions', '*', q => q.eq('id', id)); const session = sessions[0]; if (!session) throw new Error('Session not found.'); const [participants, records] = await Promise.all([rows('m_participants', 'id,full_name,business_name', q => q.eq('cohort_id', session.cohort_id).eq('active', true).order('full_name')), rows('m_attendance_records', 'participant_id,status', q => q.eq('session_id', id))]); const map = new Map(records.map(v => [v.participant_id, v.status])); const present = participants.filter(v => map.get(v.id) === 'present').length; const absent = participants.filter(v => map.get(v.id) === 'absent').length;
    return `${head(session.title, `${session.session_date} · Meeting ${session.meeting_number} · ${session.delivery_mode}`, 'CLASS REGISTER', `<button class="secondary" id="back-sessions">Back</button>${session.finalized ? '' : '<button class="primary" id="finalize-session">Finalize register</button>'}`)}<div class="attendance-summary"><div><strong>${present}</strong><span>Present</span></div><div><strong>${absent}</strong><span>Absent</span></div><div><strong>${participants.length - present - absent}</strong><span>Unmarked</span></div></div><section class="card">${participants.length ? `<div class="table-wrap"><table><thead><tr><th>Participant</th><th>Business</th><th>Attendance</th></tr></thead><tbody>${participants.map(v => { const status = map.get(v.id) || 'unmarked'; return `<tr><td><strong>${esc(v.full_name)}</strong></td><td>${esc(v.business_name || '—')}</td><td><div class="status-buttons" data-attendee="${v.id}">${['present', 'absent', 'unmarked'].map(s => `<button type="button" data-status="${s}" class="${status === s ? `selected-${s}` : ''}" ${session.finalized ? 'disabled' : ''}>${s}</button>`).join('')}</div></td></tr>`; }).join('')}</tbody></table></div>` : empty('No participants in this cohort', 'Cohort-code registrations will appear here.', 'people')}</section>`;
  }

  function account() {
    const staff = state.member.role !== 'participant'; let ref = 'Configured project'; try { ref = new URL(window.PORTAL_CONFIG.supabaseUrl).hostname.split('.')[0]; } catch {}
    const roleName = t({ admin: 'Admin', mentor: 'Mentor', stakeholder: 'Stakeholder', participant: 'Participant' }[state.member.role] || state.member.role);
    const language = `<section class="card"><div class="card-head"><div><h2>${tx('Language')}</h2><p>${tx('Choose the language for menus, buttons and messages. Your data stays the same.')}</p></div></div><div class="lang-options" role="radiogroup" aria-label="${tx('Language')}">${LANGUAGES.map(([id, label]) => `<label class="lang-option"><input type="radio" name="language" value="${id}" data-language ${state.lang === id ? 'checked' : ''}><span lang="${id}"><b>${label}</b><small>${id === 'ms' ? 'Malay' : 'Bahasa Inggeris'}</small></span></label>`).join('')}</div>${staff ? `<p class="help-text">${tx('Participant pages are translated first. Some staff pages stay in English for now.')}</p>` : ''}</section>`;
    // Technical set-up details are only useful to administrators.
    const system = state.member.role === 'admin' ? `<section class="card"><div class="card-head"><div><h2>Email redirect configuration</h2><p>Use this exact production address in Supabase Auth settings</p></div><span class="pill">${location.protocol === 'https:' ? 'Production ready' : 'Local preview'}</span></div><div class="code-block">${esc(redirectUrl())}</div><p class="help-text">In Supabase → Authentication → URL Configuration, set the production Vercel address as the Site URL and add it to Redirect URLs. Confirmation links fall back to the Site URL if the address is not allowed.</p><dl class="definition-list"><dt>Database project</dt><dd>${esc(ref)}</dd><dt>Protection</dt><dd>Row Level Security</dd><dt>Namespace</dt><dd>m_</dd></dl></section>` : '';
    return `${head(t('Account & settings'), t('Your account details and display language.'), t('ACCOUNT'))}<div class="grid-equal"><section class="card"><div class="card-head"><div><h2>${tx('Portal identity')}</h2><p>${tx('Your account')}</p></div><span class="role-badge">${esc(roleName)}</span></div><dl class="definition-list"><dt>${tx('Name')}</dt><dd>${esc(state.member.display_name)}</dd><dt>${tx('Email')}</dt><dd>${esc(state.session.user.email)}</dd><dt>${tx('Role')}</dt><dd>${esc(roleName)}</dd><dt>${tx('Status')}</dt><dd>${tx('Active')}</dd></dl></section>${language}${system}</div>`;
  }
  // Saves the choice to the account (so it follows the person to other devices) and redraws without losing input.
  async function changeLanguage(lang) {
    const saved = captureForms(); applyLang(lang);
    if (!state.member) { state.langChosen = true; renderLogin(); restoreForms(saved); return; }
    try { await rpc('m_set_language', { target_language: state.lang }); state.member.language = state.lang; }
    catch (error) { console.warn(error); toast(t('Language changed on this device only. It could not be saved to your account.')); }
    await loadPage(); restoreForms(saved);
  }
  function reports() { return `${head('Reports', 'Generate stakeholder-ready programme reports from approved records.', 'REPORTING')}<section class="card">${empty('Reports will populate from live records', 'Demographics, learning completion, attendance, income outcomes and approved stories will be consolidated here.', 'reports')}</section>`; }

  async function loadPage() {
    clearInterval(state.quizTimer); hideTip(); renderShell(); syncRoute(); $('account-menu').hidden = true; $('content').innerHTML = `<div class="loading-card">${tx('Loading live data…')}</div>`;
    state.reminderLoad = refreshBadges();
    try { let html; if (state.page === 'overview') html = await overview(); else if (state.page === 'people') html = await people(); else if (state.page === 'learning') html = await learning(); else if (state.page === 'grading') html = await grading(); else if (state.page === 'attendance') html = await attendance(); else if (state.page === 'business') html = await business(); else if (state.page === 'social') html = await socialChecks(); else if (state.page === 'profile') html = await participantProfile(state.participantId); else if (state.page === 'account') html = account(); else html = reports(); $('content').innerHTML = html; document.body.classList.toggle('focus-mode', Boolean(document.querySelector('.quiz-focus'))); document.body.classList.toggle('player-mode', Boolean(document.querySelector('.player'))); if ($('quiz-timer')) startQuizTimer(); initCharts(); if (state.generatedCode && $('generated-code-modal')) $('generated-code-modal').showModal(); if (state.generatedStaffInvite && $('staff-invite-result')) $('staff-invite-result').showModal(); if (state.openCheckin && $('business-checkin-modal')) { state.openCheckin = false; $('business-checkin-modal').showModal(); } }
    catch (error) { console.error(error); document.body.classList.remove('focus-mode', 'player-mode'); $('content').innerHTML = `${head(t('Database upgrade required'), t('One or more product tables or functions are unavailable.'), t('ACTION REQUIRED'))}<section class="notice amber">${esc(tMsg(error.message))}</section>${empty(t('Run the latest database migration'), t('Apply the newest file in supabase/migrations, then refresh this page.'), 'overview')}`; }
  }
  async function loadMembership() {
    // select('*') so the portal still opens before migration 011 adds the language column.
    const { data, error } = await state.client.from('m_memberships').select('*').eq('user_id', state.session.user.id).eq('active', true).maybeSingle(); if (error) throw error; state.member = data; if (!data) return renderNoAccess();
    // A language picked on the sign-in or sign-up page is saved to the account; otherwise the account's choice wins.
    if (state.langChosen && data.language && data.language !== state.lang) { data.language = state.lang; rpc('m_set_language', { target_language: state.lang }).catch(error => console.warn(error)); }
    state.langChosen = false; if (data.language) applyLang(data.language);
    if (data.role === 'participant') { const profiles = await rows('m_participants', 'id,user_id,onboarding_completed_at', q => q.eq('user_id', state.session.user.id)); state.participantId = profiles[0]?.id || null; if (!profiles[0]?.onboarding_completed_at) { state.page = 'profile'; resetDetails(); } }
    await loadPage();
  }

  document.addEventListener('click', async event => {
    try {
      const setLangButton = event.target.closest('[data-set-lang]'); if (setLangButton) { await changeLanguage(setLangButton.dataset.setLang); return; }
      const waLink = event.target.closest('[data-log-reminder]'); if (waLink) { logReminder(waLink); return; }
      if (event.target.closest('[data-go-update]')) { setNav(false); state.page = 'business'; resetDetails(); state.openCheckin = true; await loadPage(); return; }
      const gradedLink = event.target.closest('[data-open-graded]'); if (gradedLink) { await openGraded(gradedLink.dataset.openGraded); return; }
      const authMode = event.target.closest('[data-auth-mode]'); if (authMode) { state.authMode = authMode.dataset.authMode; renderLogin(); return; }
      const page = event.target.closest('[data-page]'); if (page && state.member) { event.preventDefault(); setNav(false); state.page = page.dataset.page; resetDetails(); await loadPage(); return; }
      if (event.target.closest('#account-trigger')) { $('account-menu').hidden = !$('account-menu').hidden; return; }
      if (event.target.closest('#sign-out') || event.target.closest('#pending-signout')) { await state.client.auth.signOut(); return; }
      if (event.target.closest('#retry-access')) { await loadMembership(); return; }
      const open = event.target.closest('[data-open]'); if (open) { $(open.dataset.open)?.showModal(); return; }
      const close = event.target.closest('[data-close-dialog]'); if (close) { close.closest('dialog').close(); return; }
      const peopleTab = event.target.closest('[data-people-tab]'); if (peopleTab) { state.peopleTab = peopleTab.dataset.peopleTab; await loadPage(); return; }
      const cohort = event.target.closest('[data-open-cohort]'); if (cohort) { state.cohortId = cohort.dataset.openCohort; await loadPage(); return; }
      if (event.target.closest('#back-cohorts')) { state.cohortId = null; state.generatedCode = null; await loadPage(); return; }
      const participant = event.target.closest('[data-open-participant]'); if (participant) { if (participant.hasAttribute('data-from-dashboard')) { state.page = 'people'; resetDetails(); } state.participantProfileId = participant.dataset.openParticipant; await loadPage(); return; }
      const deleteCourse = event.target.closest('[data-delete-course]'); if (deleteCourse) { await confirmDeleteCourse(deleteCourse.dataset.deleteCourse); return; }
      const archiveCourse = event.target.closest('[data-archive-course]'); if (archiveCourse) { const hide = archiveCourse.dataset.active === 'true'; await save(state.client.from('m_courses').update({ active: !hide }).eq('id', archiveCourse.dataset.archiveCourse), hide ? 'Course hidden from participants.' : 'Course visible to participants again.'); await loadPage(); return; }
      const deleteModule = event.target.closest('[data-delete-module]'); if (deleteModule) { await confirmDeleteContent('module', deleteModule.dataset.deleteModule, deleteModule.dataset.name); return; }
      const deleteItem = event.target.closest('[data-delete-item]'); if (deleteItem) { const [kind, id] = deleteItem.dataset.deleteItem.split(':'); await confirmDeleteContent(kind, id, deleteItem.dataset.name); return; }
      const verifyButton = event.target.closest('[data-verify-snapshot]'); if (verifyButton) { verifyButton.disabled = true; await rpc('m_review_social_snapshot', { target_snapshot: verifyButton.dataset.verifySnapshot, decision: 'verified', note: null }); toast('Verified.'); await loadPage(); return; }
      if (event.target.closest('[data-clear-screenshots]')) { await clearOldScreenshots(); await loadPage(); return; }
      const dashTab = event.target.closest('[data-dash-tab]'); if (dashTab) { state.dashTab = dashTab.dataset.dashTab; document.querySelectorAll('[data-dash-tab]').forEach(tab => { const active = tab === dashTab; tab.classList.toggle('active', active); tab.setAttribute('aria-selected', String(active)); }); document.querySelectorAll('.dash-panel').forEach(panel => { panel.hidden = panel.id !== `dash-panel-${state.dashTab}`; }); hideTip(); syncRoute(); return; }
      if (event.target.closest('#back-participant-profile')) { state.participantProfileId = null; await loadPage(); return; }
      const course = event.target.closest('[data-open-course]'); if (course) { state.courseId = course.dataset.openCourse; state.moduleId = null; openItem(null); await loadPage(); return; }
      const resume = event.target.closest('[data-resume-course]'); if (resume) { state.courseId = resume.dataset.resumeCourse; openItem(null); state.resume = true; await loadPage(); return; }
      if (event.target.closest('[data-course-home]')) { openItem(null); await loadPage(); return; }
      const openItemButton = event.target.closest('[data-open-item]'); if (openItemButton) { await goToItem(openItemButton.dataset.openItem); return; }
      const nextItemButton = event.target.closest('[data-next-item]'); if (nextItemButton) { if (nextItemButton.dataset.completeFirst) await completeResource(nextItemButton.dataset.completeFirst); await goToItem(nextItemButton.dataset.nextItem); return; }
      const finishButton = event.target.closest('[data-finish-course]'); if (finishButton) { if (finishButton.dataset.completeFirst) await completeResource(finishButton.dataset.completeFirst); openItem(null); toast('You reached the end of this course.'); await loadPage(); return; }
      const completeButton = event.target.closest('[data-complete-item]'); if (completeButton) { await completeResource(completeButton.dataset.completeItem); toast('Marked as completed.'); await loadPage(); return; }
      const startButton = event.target.closest('[data-start-assessment]'); if (startButton) { startButton.disabled = true; const started = await rpc('m_start_assessment', { target_assessment: startButton.dataset.startAssessment }); state.attempt = attemptState(started, startButton.dataset.startAssessment); state.assessmentId = startButton.dataset.startAssessment; state.itemId = null; state.quiz = true; await loadPage(); window.scrollTo({ top: 0 }); return; }
      if (event.target.closest('#exit-quiz')) { clearInterval(state.quizTimer); state.quiz = false; toast(state.attempt?.deadline ? 'Your attempt is still open and the timer keeps running.' : 'Your answers are kept on this device until you submit.'); await loadPage(); return; }
      if (event.target.closest('#toggle-outline')) { setOutline(!state.outlineOpen); return; }
      if (event.target.closest('#close-outline')) { setOutline(false); $('toggle-outline')?.focus(); return; }
      const moduleToggle = event.target.closest('[data-toggle-outline-module]'); if (moduleToggle) { const id = moduleToggle.dataset.toggleOutlineModule; const list = moduleToggle.nextElementSibling; const open = list.hidden; list.hidden = !open; moduleToggle.setAttribute('aria-expanded', String(open)); if (open) state.collapsedModules.delete(id); else state.collapsedModules.add(id); return; }
      const railButton = event.target.closest('[data-rail]'); if (railButton) { if (railButton.closest('.item-title-actions') && state.rail === railButton.dataset.rail) return; setRail(railButton.dataset.rail); return; }
      const moveButton = event.target.closest('[data-move-item]'); if (moveButton) { const [kind, id] = moveButton.dataset.moveItem.split(':'); await rpc('m_move_module_item', { target_kind: kind, target_item: id, direction: moveButton.dataset.direction }); await loadPage(); return; }
      const editResource = event.target.closest('[data-edit-resource]'); if (editResource) { const resource = state.resourceCache.get(editResource.dataset.editResource); if (resource) fillContentForm(resource.module_id, resource); return; }
      if (event.target.closest('#back-courses')) { state.courseId = null; await loadPage(); return; }
      if (event.target.closest('#back-my-courses')) { state.courseId = null; openItem(null); await loadPage(); return; }
      const content = event.target.closest('[data-add-content]'); if (content) { fillContentForm(content.dataset.addContent); return; }
      const newAssessment = event.target.closest('[data-new-assessment]'); if (newAssessment) { const dialog = $('assessment-modal'); dialog.querySelector('form').reset(); dialog.querySelector('[name=module_id]').value = newAssessment.dataset.newAssessment; dialog.showModal(); return; }
      const assessment = event.target.closest('[data-open-assessment]'); if (assessment && !assessment.disabled) { state.assessmentId = assessment.dataset.openAssessment; await loadPage(); return; }
      if (event.target.closest('#back-course-workspace')) { state.assessmentId = null; await loadPage(); return; }
      if (event.target.closest('#toggle-assessment')) { const button = event.target.closest('#toggle-assessment'); await save(state.client.from('m_assessments').update({ published: button.dataset.published !== 'true' }).eq('id', state.assessmentId), 'Assessment visibility updated.'); await loadPage(); return; }
      const deleteQuestion = event.target.closest('[data-delete-question]'); if (deleteQuestion) { if (window.confirm('Remove this question and its answer key?')) { await save(state.client.from('m_assessment_questions').delete().eq('id', deleteQuestion.dataset.deleteQuestion), 'Question removed.'); await loadPage(); } return; }
      const toggle = event.target.closest('[data-toggle-module]'); if (toggle) { await save(state.client.from('m_modules').update({ published: toggle.dataset.published !== 'true' }).eq('id', toggle.dataset.toggleModule), 'Module visibility updated.'); await loadPage(); return; }
      const removeAccess = event.target.closest('[data-remove-course-cohort]'); if (removeAccess) { if (window.confirm('Remove this course from the cohort? Participants will lose access.')) { await save(state.client.from('m_course_cohort_access').delete().eq('course_id', state.courseId).eq('cohort_id', removeAccess.dataset.removeCourseCohort), 'Cohort access removed.'); await loadPage(); } return; }
      const saveMember = event.target.closest('[data-save-member]'); if (saveMember) { const tr = saveMember.closest('[data-membership]'); await save(state.client.from('m_memberships').update({ role: tr.querySelector('[data-role]').value, active: tr.querySelector('[data-active]').checked }).eq('user_id', tr.dataset.membership), 'Staff access updated.'); await loadPage(); return; }
      const saveMentor = event.target.closest('[data-save-mentor]'); if (saveMentor) { const tr = saveMentor.closest('[data-participant]'); await save(state.client.from('m_participants').update({ mentor_user_id: tr.querySelector('[data-mentor]').value || null }).eq('id', tr.dataset.participant), 'Mentor assignment updated.'); await loadPage(); return; }
      if (event.target.closest('#copy-generated-code')) { await navigator.clipboard.writeText($('generated-code-value').textContent); event.target.textContent = 'Copied'; return; }
      if (event.target.closest('#copy-staff-invite')) { const code = $('staff-invite-code').textContent; await navigator.clipboard.writeText(`${location.origin}${location.pathname}?staffInvite=${encodeURIComponent(code)}`); event.target.textContent = 'Link copied'; return; }
      const registerButton = event.target.closest('[data-register]'); if (registerButton) { state.sessionId = registerButton.dataset.register; await loadPage(); return; }
      if (event.target.closest('#back-sessions')) { state.sessionId = null; await loadPage(); return; }
      if (event.target.closest('#finalize-session')) { await save(state.client.from('m_attendance_sessions').update({ finalized: true, finalized_at: new Date().toISOString() }).eq('id', state.sessionId), 'Register finalized.'); await loadPage(); return; }
      const status = event.target.closest('[data-status]'); if (status) { const participantId = status.closest('[data-attendee]').dataset.attendee; await save(state.client.from('m_attendance_records').upsert({ session_id: state.sessionId, participant_id: participantId, status: status.dataset.status, marked_by: state.session.user.id, marked_at: new Date().toISOString() }, { onConflict: 'session_id,participant_id' }), 'Attendance updated.'); await loadPage(); return; }



      const submission = event.target.closest('[data-open-submission]'); if (submission) { state.submissionId = submission.dataset.openSubmission; await loadPage(); return; }
      if (event.target.closest('#back-grading')) { state.submissionId = null; await loadPage(); return; }
      if (event.target.closest('#reset-dashboard-filters')) { state.filters = { month: '', programme: '', cohort: '', state: '', sort: 'count_desc' }; await loadPage(); }
    } catch (error) { console.error(error); const form = event.target.closest('form'); if (!setFormError(form, error.message || 'Action failed.')) toast(error.message || 'Action failed.'); }
  });

  document.addEventListener('input', event => {
    if (event.target.closest('#assessment-submit-form')) saveDraft(event.target.closest('form'));
    // Net profit fills in as sales minus costs until the person types their own figure.
    const autoGrid = event.target.closest('[data-auto-profit]');
    if (autoGrid) { const profit = autoGrid.querySelector('[data-profit]'); const sales = autoGrid.querySelector('[name=baseline_sales], [name=sales]'); const costs = autoGrid.querySelector('[name=baseline_costs], [name=operating_costs]'); if (event.target === profit) profit.dataset.touched = '1'; else if (profit && profit.dataset.touched !== '1' && [sales, costs].includes(event.target) && sales.value !== '' && costs.value !== '') profit.value = Number(sales.value) - Number(costs.value); }
    const people = event.target.dataset.peopleFilter; if (people === 'search') { state.peopleFilters.search = event.target.value; clearTimeout(state.filterTimer); state.filterTimer = setTimeout(() => loadPage(), 250); }
    const course = event.target.dataset.courseFilter; if (course === 'search') { state.courseFilters.search = event.target.value; clearTimeout(state.filterTimer); state.filterTimer = setTimeout(() => loadPage(), 250); }
  });
  document.addEventListener('change', async event => {
    if (event.target.matches('[data-language]')) { await changeLanguage(event.target.value); return; }
    if (event.target.name === 'kind' && event.target.closest('#content-modal-form')) showContentFields(event.target.value);
    if (event.target.closest('#assessment-submit-form')) saveDraft(event.target.closest('form'));
    if (event.target.id === 'question-type') { const automatic = ['multiple_choice', 'checkboxes'].includes(event.target.value); document.querySelector('[data-auto-question]').hidden = !automatic; document.querySelector('[data-manual-question]').hidden = automatic; }
    if (event.target.matches('[data-social-month]')) { state.socialMonth = event.target.value; await loadPage(); }
    if (event.target.matches('[data-use-platform]')) { const fields = event.target.closest('.platform-block')?.querySelector('[data-platform-fields]'); if (fields) fields.hidden = !event.target.checked; }
    if (event.target.dataset.dashboardFilter) { state.filters[event.target.dataset.dashboardFilter] = event.target.value; if (event.target.dataset.dashboardFilter === 'programme') state.filters.cohort = ''; await loadPage(); }
    if (event.target.dataset.peopleFilter && event.target.dataset.peopleFilter !== 'search') { state.peopleFilters[event.target.dataset.peopleFilter] = event.target.value; await loadPage(); }
    if (event.target.dataset.courseFilter && event.target.dataset.courseFilter !== 'search') { state.courseFilters[event.target.dataset.courseFilter] = event.target.value; await loadPage(); }
  });

  document.addEventListener('submit', async event => {
    event.preventDefault(); const form = event.target; const formData = new FormData(form); const data = Object.fromEntries(formData.entries()); const button = form.querySelector('[type=submit]'); setFormError(form, ''); if ($('login-message')) { $('login-message').textContent = ''; $('login-message').className = 'login-message'; } if (button) button.disabled = true;
    try {
      if (form.id === 'password-login') { const { error } = await state.client.auth.signInWithPassword({ email: data.email, password: data.password }); if (error) throw error; return; }
      if (form.id === 'participant-signup') {
        state.langChosen = true; checkSignupFields(data); const code = String(data.signup_code).trim().toUpperCase(); const { data: valid, error: validationError } = await state.client.rpc('m_validate_signup_code', { raw_code: code }); if (validationError) throw validationError; if (!valid?.length) throw new Error('This cohort code is invalid, expired or has reached its signup limit.');
        const { data: authData, error } = await state.client.auth.signUp({ email: data.email, password: data.password, options: { emailRedirectTo: redirectUrl(), data: { signup_code: code, display_name: data.display_name.trim() } } }); if (error) throw signupError(error, 'This cohort code could not be applied. It may have just expired or reached its signup limit. Ask your programme administrator for a new code.');
        // With Supabase "Confirm email" off, signUp returns a session and onAuthStateChange opens onboarding.
        if (!authData.session) { state.authMode = 'signin'; renderLogin(t('Account created for {cohort}, but the portal still requires email confirmation before your first sign-in. If no email arrives, contact your programme administrator.', { cohort: valid[0].cohort_name }), 'success'); } return;
      }
      if (form.id === 'staff-signup') {
        state.langChosen = true; checkSignupFields(data); const code = String(data.staff_invite_code).trim().toUpperCase(); const { data: valid, error: validationError } = await state.client.rpc('m_validate_staff_invite', { raw_code: code, target_email: data.email }); if (validationError) throw validationError; if (!valid?.length) throw new Error('This staff invitation is invalid, expired or belongs to another email.');
        const { data: authData, error } = await state.client.auth.signUp({ email: data.email, password: data.password, options: { emailRedirectTo: redirectUrl(), data: { staff_invite_code: code } } }); if (error) throw signupError(error, 'This invitation could not be applied. It may have just expired or already been used. Ask an administrator for a new invitation.');
        if (!authData.session) { state.authMode = 'signin'; renderLogin(`${valid[0].invited_role} account created, but the portal still requires email confirmation before your first sign-in. If no email arrives, contact an administrator.`, 'success'); } return;
      }
      if (form.id === 'programme-modal-form') await save(state.client.from('m_programmes').insert({ name: data.name, description: data.description || null }), 'Programme created.');
      else if (form.id === 'cohort-modal-form') await save(state.client.from('m_cohorts').insert({ programme_id: data.programme_id, name: data.name, state: data.state || null, starts_on: data.starts_on || null, ends_on: data.ends_on || null }), 'Cohort created.');
      else if (form.id === 'signup-code-modal-form') { const { data: result, error } = await state.client.rpc('m_create_signup_code', { target_cohort: data.cohort_id, valid_until: new Date(data.valid_until).toISOString(), allowed_uses: Number(data.allowed_uses) }); if (error) throw error; state.generatedCode = result?.[0]; if (!state.generatedCode) throw new Error('The signup code could not be generated.'); form.closest('dialog')?.close(); await loadPage(); return; }
      else if (form.id === 'staff-invite-modal-form') { const { data: result, error } = await state.client.rpc('m_create_staff_invite', { target_email: data.email, target_display_name: data.display_name, target_role: data.role, valid_until: new Date(data.valid_until).toISOString() }); if (error) throw error; state.generatedStaffInvite = { ...result?.[0], email: data.email, display_name: data.display_name }; if (!state.generatedStaffInvite.invitation_code) throw new Error('The invitation could not be created.'); form.closest('dialog')?.close(); await loadPage(); return; }
      else if (form.id === 'cohort-access-modal-form') await save(state.client.from('m_cohort_access').upsert({ user_id: data.user_id, cohort_id: data.cohort_id }, { onConflict: 'user_id,cohort_id' }), 'Staff visibility granted.');
      else if (form.id === 'course-modal-form') { const { data: created, error } = await state.client.from('m_courses').insert({ title: data.title, description: data.description || null, created_by: state.session.user.id }).select('id').single(); if (error) throw error; state.courseId = created.id; toast('Course workspace created.'); form.closest('dialog')?.close(); await loadPage(); return; }
      else if (form.id === 'course-access-modal-form') await save(state.client.from('m_course_cohort_access').upsert({ course_id: data.course_id, cohort_id: data.cohort_id, assigned_by: state.session.user.id }, { onConflict: 'course_id,cohort_id' }), 'Course granted to the cohort.');
      else if (form.id === 'module-modal-form') await save(state.client.from('m_modules').insert({ course_id: data.course_id, title: data.title, description: data.description || null, sequence_number: Number(data.sequence_number), pass_mark: Number(data.pass_mark), published: data.published === 'true', created_by: state.session.user.id }), 'Module added.');
      else if (form.id === 'content-modal-form') { const kind = formData.get('kind'); if (kind === 'reading' && !data.content?.trim()) throw new Error('Add the reading text before saving.'); if (kind !== 'reading' && !data.external_url?.trim()) throw new Error(`Add the ${typeLabels[kind].toLowerCase()} link before saving.`); const item = { title: data.title.trim(), kind, content: kind === 'reading' ? data.content.trim() : null, external_url: kind === 'reading' ? null : data.external_url.trim(), duration_minutes: data.duration_minutes ? Number(data.duration_minutes) : null, points: Number(data.points || 0), transcript: kind === 'video' && data.transcript?.trim() ? data.transcript.trim() : null, files: parseFiles(data.files), required: formData.has('required') }; if (data.resource_id) await save(state.client.from('m_module_resources').update(item).eq('id', data.resource_id), 'Learning item updated.'); else await save(state.client.from('m_module_resources').insert({ module_id: data.module_id, ...item }), 'Learning item added.'); }
      else if (form.id === 'assessment-modal-form') { const { data: created, error } = await state.client.from('m_assessments').insert({ module_id: data.module_id, title: data.title, description: data.description || null, pass_mark: Number(data.pass_mark), grading_mode: data.grading_mode, max_attempts: data.max_attempts ? Number(data.max_attempts) : null, time_limit_minutes: data.time_limit_minutes ? Number(data.time_limit_minutes) : null, due_at: data.due_at ? new Date(data.due_at).toISOString() : null, points: Number(data.points || 0), created_by: state.session.user.id }).select('id').single(); if (error) throw error; state.assessmentId = created.id; toast('Assessment created. Add the first question.'); form.closest('dialog')?.close(); await loadPage(); return; }
      else if (form.id === 'assessment-settings-modal-form') await save(state.client.from('m_assessments').update({ title: data.title, description: data.description || null, pass_mark: Number(data.pass_mark), max_attempts: data.max_attempts ? Number(data.max_attempts) : null, time_limit_minutes: data.time_limit_minutes ? Number(data.time_limit_minutes) : null, due_at: data.due_at ? new Date(data.due_at).toISOString() : null, points: Number(data.points || 0) }).eq('id', data.assessment_id), 'Assessment settings saved.');
      else if (form.id === 'question-modal-form') {
        const automatic = ['multiple_choice', 'checkboxes'].includes(data.question_type); let options = null; let correctAnswer = null;
        if (automatic) { options = String(data.options || '').split(/\r?\n/).map(v => v.trim()).filter(Boolean); if (options.length < 2) throw new Error('Add at least two answer choices.'); const numbers = String(data.correct_options || '').split(',').map(v => Number(v.trim())).filter(Number.isInteger); if (!numbers.length || numbers.some(v => v < 1 || v > options.length)) throw new Error('Enter valid correct choice numbers.'); if (data.question_type === 'multiple_choice' && numbers.length !== 1) throw new Error('Multiple choice requires exactly one correct choice.'); correctAnswer = data.question_type === 'multiple_choice' ? options[numbers[0] - 1] : [...new Set(numbers)].sort((a, b) => a - b).map(v => options[v - 1]); }
        const { data: question, error } = await state.client.from('m_assessment_questions').insert({ assessment_id: state.assessmentId, prompt: data.prompt, question_type: data.question_type, options, required: formData.has('required'), points: Number(data.points), sequence_number: Number(data.sequence_number) }).select('id').single(); if (error) throw error; if (automatic) { const { error: keyError } = await state.client.from('m_assessment_keys').insert({ question_id: question.id, correct_answer: correctAnswer, explanation: data.explanation || null }); if (keyError) throw keyError; }
        const types = await rows('m_assessment_questions', 'question_type', q => q.eq('assessment_id', state.assessmentId)); const hasAuto = types.some(v => ['multiple_choice', 'checkboxes'].includes(v.question_type)); const hasManual = types.some(v => !['multiple_choice', 'checkboxes'].includes(v.question_type)); await state.client.from('m_assessments').update({ grading_mode: hasAuto && hasManual ? 'mixed' : hasManual ? 'mentor' : 'automatic' }).eq('id', state.assessmentId); toast('Question added.'); form.closest('dialog')?.close(); await loadPage(); return;
      }
      else if (form.id === 'business-profile-form') { await submitBaseline(form, null); toast('Business profile saved.'); state.page = 'learning'; await loadMembership(); return; }
      else if (form.id === 'staff-baseline-modal-form') { await submitBaseline(form, state.participantProfileId); toast('Sign-up baseline saved.'); }
      else if (form.id === 'staff-monthly-modal-form') { await submitMonthly(form, state.participantProfileId); toast('Monthly update saved for the participant.'); }
      else if (form.classList.contains('query-form')) { await rpc('m_review_social_snapshot', { target_snapshot: form.dataset.snapshot, decision: 'queried', note: data.note }); toast('Query sent to the participant.'); await loadPage(); return; }
      else if (form.id === 'business-checkin-modal-form') { await submitMonthly(form, null); toast('Monthly update published.'); }
      else if (form.id === 'session-modal-form') await save(state.client.from('m_attendance_sessions').insert({ cohort_id: data.cohort_id, meeting_number: Number(data.meeting_number), session_date: data.session_date, starts_at: data.starts_at || null, title: data.title, delivery_mode: data.delivery_mode, join_url: data.join_url || null, location: data.location || null, created_by: state.session.user.id }), 'Class register created.');
      else if (form.classList.contains('note-form')) { await save(state.client.from('m_private_notes').upsert({ participant_id: state.participantId, resource_id: form.dataset.resource, note: data.note || '', updated_at: new Date().toISOString() }, { onConflict: 'participant_id,resource_id' }), 'Private notes saved.'); return; }
      else if (form.id === 'assessment-submit-form') { await submitQuiz(form); return; }
      else if (form.id === 'grade-submission-form') { const { data: result, error } = await state.client.rpc('m_grade_submission', { target_submission: form.dataset.submission, grade_score: Number(data.grade_score), grade_feedback: data.grade_feedback }); if (error) throw error; toast(`Grade published: ${result.final_score}%.`); await loadPage(); return; }
      else return;
      form.closest('dialog')?.close(); await loadPage();
    } catch (error) { console.error(error); const message = error.message || 'Action failed.'; if (!setFormError(form, message)) { const login = $('login-message'); if (login && ['password-login', 'participant-signup', 'staff-signup'].includes(form.id)) { login.textContent = tMsg(message); login.className = 'login-message error'; } else toast(message); } }
    finally { if (button) button.disabled = false; }
  });

  async function start() {
    applyRoute(); applyLang(state.lang); initNavDrawer(); initTips(); watchForPhone(); const cfg = window.PORTAL_CONFIG || {}; if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) throw new Error('Supabase configuration missing.');
    state.client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    const { data, error } = await state.client.auth.getSession(); if (error) return renderLogin(error.message, 'error'); state.session = data.session; if (!state.session) renderLogin(); else await loadMembership();
    // Supabase re-announces SIGNED_IN (and refreshes the token) when the tab regains focus. For the same
    // signed-in person, keep the fresh session but leave the page alone; only a new user or sign-out redraws.
    state.client.auth.onAuthStateChange((event, session) => {
      if (!['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED', 'TOKEN_REFRESHED'].includes(event)) return;
      if (!session) { if (!state.session) return; state.session = null; state.member = null; state.participantId = null; resetDetails(); state.authMode = 'signin'; renderLogin(); return; }
      const sameUser = state.session?.user?.id === session.user.id && state.member;
      state.session = session;
      if (sameUser || event === 'TOKEN_REFRESHED') return;
      state.member = null; state.participantId = null;
      setTimeout(() => loadMembership().catch(error => renderLogin(error.message, 'error')), 0);
    });
    // Coming back to the tab refreshes only the reminder badges, never the page.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.member) refreshBadges(); });
  }
  start().catch(error => { console.error(error); $('content').innerHTML = `<section class="card setup-card"><h1>Portal could not start</h1><p>${esc(error.message)}</p></section>`; });
})();
