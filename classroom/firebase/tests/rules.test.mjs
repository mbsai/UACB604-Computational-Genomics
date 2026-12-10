// Security-rule tests against the Firebase emulator.
//   node rules.test.mjs ../database.rules.json      (with the database emulator running on 127.0.0.1:9000)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import fs from 'node:fs';
const ADMIN = 'admin-uid', T2 = 't2-uid', X = 'outsider-uid';
const rules = fs.readFileSync(process.argv[2], 'utf8').replaceAll('ADMIN_UID', ADMIN);
const env = await initializeTestEnvironment({ projectId: 'demo-uacb604', database: { rules, host: '127.0.0.1', port: 9000 } });
const google = { firebase: { sign_in_provider: 'google.com' } }, anon = { firebase: { sign_in_provider: 'anonymous' } };
const db = (uid, tok) => (uid ? env.authenticatedContext(uid, tok || anon) : env.unauthenticatedContext()).database();
const G = (uid) => db(uid, google);
let pass = 0, fail = 0;
async function t(name, p) { try { await p; pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } }
const ts = { '.sv': 'timestamp' };
const A = 'sessions/2026-12-12_0930_admin', B_ = 'sessions/2026-12-12_1130_t2';
const sidA = A.split('/')[1], sidB = B_.split('/')[1];
const ans = { slide: 3, label: 'Quiz 1', correct: true, answer: 'B', time: ts };

// --- teachers ask for access; only the admin approves
await t('a new teacher can request access', assertSucceeds(G(X).ref('requests/' + X).set({ name: 'Ravi', email: 'ravi@example.com', at: ts })));
await t('T2 requests access', assertSucceeds(G(T2).ref('requests/' + T2).set({ name: 'Meera', email: 'meera@example.com', at: ts })));
await t('a student (anonymous) cannot request teacher access', assertFails(db('s1').ref('requests/s1').set({ name: 'S', email: '', at: ts })));
await t('nobody can file a request for someone else', assertFails(G(X).ref('requests/' + T2).set({ name: 'Fake', email: '', at: ts })));
await t('a requester cannot read the request list', assertFails(G(X).ref('requests').get()));
await t('the admin reads the request list', assertSucceeds(G(ADMIN).ref('requests').get()));
await t('a requester cannot approve themself', assertFails(G(X).ref('teachers/' + X).set({ name: 'Ravi', added: ts })));
await t('the admin approves T2', assertSucceeds(G(ADMIN).ref('teachers/' + T2).set({ name: 'Meera', email: 'meera@example.com', added: ts })));
await t('T2 sees their own approval', assertSucceeds(G(T2).ref('teachers/' + T2).get()));
await t('T2 cannot read the teacher list', assertFails(G(T2).ref('teachers').get()));
await t('T2 cannot approve others', assertFails(G(T2).ref('teachers/' + X).set({ name: 'Ravi', added: ts })));
await t('the admin reads the teacher list', assertSucceeds(G(ADMIN).ref('teachers').get()));

// --- classes are owned by the teacher who starts them
await t('admin starts class A (owner)', assertSucceeds(G(ADMIN).ref(A + '/owner').set(ADMIN)));
await t('admin lists class A', assertSucceeds(G(ADMIN).ref('classes/' + ADMIN + '/' + sidA).set({ started: ts, name: 'Sai' })));
await t('admin makes class A current', assertSucceeds(G(ADMIN).ref('current').set({ session: sidA, started: ts, owner: ADMIN, ownerName: 'Sai' })));
await t('admin moves the slides in A', assertSucceeds(G(ADMIN).ref(A + '/state').set({ deck: 'unit03|3,1', h: 2, v: 0, f: -1 })));
await t('an unapproved teacher cannot start a class', assertFails(G(X).ref('sessions/x1/owner').set(X)));
await t('an unapproved teacher cannot make a class current', assertFails(G(X).ref('current').set({ session: 'x1', started: ts, owner: X, ownerName: 'Ravi' })));
await t('T2 cannot move the slides of A', assertFails(G(T2).ref(A + '/state').set({ deck: 'x', h: 9, v: 0, f: -1 })));
await t('T2 cannot read class A', assertFails(G(T2).ref(A).get()));
await t('T2 cannot delete class A', assertFails(G(T2).ref(A).remove()));
await t('T2 cannot start a class in the admin\'s name', assertFails(G(T2).ref(B_ + '/owner').set(ADMIN)));
await t('T2 starts class B (owner)', assertSucceeds(G(T2).ref(B_ + '/owner').set(T2)));
await t('T2 cannot point "current" at the admin\'s class', assertFails(G(T2).ref('current').set({ session: sidA, started: ts, owner: T2, ownerName: 'Meera' })));
await t('T2 lists class B under their own name only', assertSucceeds(G(T2).ref('classes/' + T2 + '/' + sidB).set({ started: ts, name: 'Meera' })));
await t('T2 cannot add to the admin\'s class list', assertFails(G(T2).ref('classes/' + ADMIN + '/fake').set({ started: ts, name: 'x' })));
await t('T2 reads own class list', assertSucceeds(G(T2).ref('classes/' + T2).get()));
await t('T2 cannot read the admin\'s class list', assertFails(G(T2).ref('classes/' + ADMIN).get()));
await t('the admin reads everyone\'s class lists', assertSucceeds(G(ADMIN).ref('classes').get()));
await t('T2 makes class B current', assertSucceeds(G(T2).ref('current').set({ session: sidB, started: ts, owner: T2, ownerName: 'Meera' })));
await t('T2 moves the slides in B', assertSucceeds(G(T2).ref(B_ + '/state').set({ deck: 'unit03|3,1', h: 1, v: 0, f: -1 })));
await t('a student cannot end the class', assertFails(db('a').ref('current').remove()));
await t('an unapproved teacher cannot end the class', assertFails(G(X).ref('current').remove()));

// --- students (anonymous): only the current class
await t('signed-out user cannot read current', assertFails(db(null).ref('current').get()));
await t('student reads current', assertSucceeds(db('a').ref('current').get()));
await t('student reads slide state', assertSucceeds(db('a').ref(B_ + '/state').get()));
await t('student cannot write slide state', assertFails(db('a').ref(B_ + '/state').set({ deck: 'x', h: 9, v: 0, f: -1 })));
await t('student cannot make a class current', assertFails(db('a').ref('current').set({ session: sidB, started: ts, owner: 'a', ownerName: 'x' })));
await t('student joins the current class', assertSucceeds(db('a').ref(B_ + '/students/a').set({ name: 'Asha Kumar', joined: ts })));
await t('student B joins', assertSucceeds(db('b').ref(B_ + '/students/b').set({ name: 'Bhanu', joined: ts })));
await t('student cannot join a class that is not running', assertFails(db('c').ref(A + '/students/c').set({ name: 'Chitra', joined: ts })));
await t('student cannot write another student', assertFails(db('a').ref(B_ + '/students/b').set({ name: 'Hacked', joined: ts })));
await t('name too short rejected', assertFails(db('c').ref(B_ + '/students/c').set({ name: 'X', joined: ts })));
await t('name too long rejected', assertFails(db('c').ref(B_ + '/students/c').set({ name: 'X'.repeat(41), joined: ts })));
await t('extra fields rejected', assertFails(db('c').ref(B_ + '/students/c').set({ name: 'Chitra', joined: ts, admin: true })));
await t('student cannot read the roster', assertFails(db('a').ref(B_ + '/students').get()));
await t('student reads own record', assertSucceeds(db('a').ref(B_ + '/students/a').get()));
await t('student submits first answer', assertSucceeds(db('a').ref(B_ + '/answers/a/unit03|3,1/quiz1').set(ans)));
await t('second answer to same question is locked', assertFails(db('a').ref(B_ + '/answers/a/unit03|3,1/quiz1').set({ ...ans, correct: false })));
await t('answer cannot be deleted', assertFails(db('a').ref(B_ + '/answers/a/unit03|3,1/quiz1').remove()));
await t('cannot answer as someone else', assertFails(db('a').ref(B_ + '/answers/b/unit03|3,1/quiz1').set(ans)));
await t('cannot answer without joining', assertFails(db('z').ref(B_ + '/answers/z/unit03|3,1/quiz1').set(ans)));
await t('client-chosen time rejected', assertFails(db('a').ref(B_ + '/answers/a/unit03|3,1/quiz2').set({ ...ans, time: 12345 })));
await t('bad answer shape rejected', assertFails(db('a').ref(B_ + '/answers/a/unit03|3,1/quiz3').set({ slide: 'x', label: 1, correct: 'yes', answer: 'B', time: ts })));
await t('student cannot read others answers', assertFails(db('b').ref(B_ + '/answers/a').get()));
await t('student writes own focus', assertSucceeds(db('a').ref(B_ + '/focus/a').set({ away: 2, awayMs: 4000, now: false })));
await t('student adds to own focus totals', assertSucceeds(db('a').ref(B_ + '/focus/a').update({ away: { '.sv': { increment: 1 } }, awayMs: { '.sv': { increment: 1500 } }, now: true })));
await t('student cannot lower own focus totals', assertFails(db('a').ref(B_ + '/focus/a').set({ away: 0, awayMs: 0, now: false })));
await t('student cannot write others focus', assertFails(db('a').ref(B_ + '/focus/b').set({ away: 0, awayMs: 0, now: false })));
await t('student cannot read focus', assertFails(db('a').ref(B_ + '/focus').get()));
await t('student cannot read the class lists', assertFails(db('a').ref('classes').get()));

// --- which units the home page shows: everyone reads, only the admin changes
await t('anyone, even signed out, reads the visible units', assertSucceeds(db(null).ref('published').get()));
await t('the admin reveals unit 1', assertSucceeds(G(ADMIN).ref('published/1').set(true)));
await t('the admin hides unit 12', assertSucceeds(G(ADMIN).ref('published/12').set(false)));
await t('only units 1-12 exist', assertFails(G(ADMIN).ref('published/13').set(true)));
await t('a visible-unit flag must be true or false', assertFails(G(ADMIN).ref('published/2').set('yes')));
await t('an approved teacher cannot reveal units', assertFails(G(T2).ref('published/2').set(true)));
await t('a student cannot reveal units', assertFails(db('a').ref('published/2').set(true)));
await t('signed out, nobody can reveal units', assertFails(db(null).ref('published/2').set(true)));

// --- ending a class: only its owner or the admin
await t('T2 stamps the end time on her class record', assertSucceeds(G(T2).ref('classes/' + T2 + '/' + sidB + '/ended').set(ts)));
await t('T2 ends her own class', assertSucceeds(G(T2).ref('current').remove()));
await t('admin starts class A again', assertSucceeds(G(ADMIN).ref('current').set({ session: sidA, started: ts, owner: ADMIN, ownerName: 'Sai' })));
await t('T2 cannot end the admin\'s class', assertFails(G(T2).ref('current').remove()));
await t('the admin ends any class', assertSucceeds(G(ADMIN).ref('current').remove()));

// --- reading and deleting records
await t('T2 reads their whole class', assertSucceeds(G(T2).ref(B_).get()));
await t('the admin reads T2\'s class', assertSucceeds(G(ADMIN).ref(B_).get()));
await t('the admin deletes T2\'s class index entry', assertSucceeds(G(ADMIN).ref('classes/' + T2 + '/' + sidB).remove()));
await t('T2 deletes their own class', assertSucceeds(G(T2).ref(B_).remove()));

// --- removing a teacher
await t('the admin removes T2', assertSucceeds(G(ADMIN).ref('teachers/' + T2).remove()));
await t('a removed teacher cannot start a class', assertFails(G(T2).ref('sessions/again/owner').set(T2)));
await t('nothing at the root for students', assertFails(db('a').ref('/').get()));
await t('students cannot create new top-level data', assertFails(db('a').ref('other').set(1)));
await env.cleanup();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
