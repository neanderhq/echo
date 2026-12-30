import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// The runner supplies a separate run-scoped inbox for each person, so the
// workspace administrator and customer are distinct accounts.
export async function certify({ origin: address, inbox, mailToken, people = {}, reviewBrowser }, request = fetch, wait = pause) {
  const origin = new URL(address);
  assert.equal(origin.protocol, 'https:');
  assert.equal(origin.href, origin.origin + '/');
  assert.ok(inbox && mailToken, 'Require the dedicated certification inbox');

  async function mail(path, token) {
    const response = await request(new URL(path, 'https://api.mail.tm'), {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200, 'Certification mailbox request');
    return response.json();
  }
  function mailbox(role) {
    const box = people[role];
    assert.ok(box?.address && box.token, `Require the run-scoped ${role} inbox`);
    return box;
  }
  const customerBox = { address: inbox, token: mailToken };
  assert.equal((await mail('/me', mailToken)).address, inbox, 'The inbox belongs to the supplied token');
  const existing = async box => new Set((await mail('/messages', box.token))['hydra:member'].map(row => row.id));
  async function received(box, subject, before, content) {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      for (const row of (await mail('/messages', box.token))['hydra:member']) {
        if (before.has(row.id) || row.subject !== subject) continue;
        const message = await mail('/messages/' + encodeURIComponent(row.id), box.token);
        if (message.to.some(to => to.address === box.address) && message.text?.includes(content)) {
          assert.ok(message.html?.length, 'The delivered message also includes HTML');
          return message;
        }
      }
      await wait(3_000);
    }
    throw new Error('No matching message arrived from this deployment');
  }

  const admin = { cookie: '' };
  const customer = { cookie: '' };
  async function app(path, actor, body, expected = 200) {
    // Customers have a session of the public page only. Its routes leave out every team resource.
    const route = actor?.cookie.startsWith('echo_visitor=') ? path.replace('/api/echo/', '/api/portal/') : path;
    const response = await request(new URL(route, origin), {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Origin: origin.origin, ...(actor?.cookie ? { Cookie: actor.cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, expected, `${body === undefined ? 'GET' : 'POST'} ${path}`);
    return response;
  }
  async function join(kind, box, actor, details, staffRole) {
    const before = await existing(box);
    if (staffRole) await app(base + '/invitations', admin, { email: box.address, role: staffRole }, 202);
    else await app('/api/onboarding/' + kind, null,
      kind === 'company' ? { email: box.address } : { email: box.address, workspace, board: 'requests' }, 202);
    const subject = staffRole ? 'You’re invited to a Neander Customer Feedback workspace' : kind === 'company'
      ? 'Verify your email to create a Neander Customer Feedback workspace' : 'Confirm your email for Fictional Echo certification feedback';
    const message = await received(box, subject, before, origin.origin + '/join#token=');
    const link = new URL(message.text.match(/https?:\/\/[^\s]+#token=[\w-]{43}/)?.[0]);
    assert.equal(link.origin, origin.origin);
    assert.equal(link.pathname, '/join');
    const token = new URLSearchParams(link.hash.slice(1)).get('token');
    const response = await app('/api/onboarding/complete', null,
      { token, password, name: 'Fictional Echo reviewer', ...details });
    actor.cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    assert.ok(actor.cookie, 'Verified onboarding establishes an app session');
  }

  const run = randomUUID();
  const workspace = 'cert-' + run;
  const base = '/api/echo/' + workspace;
  const password = 'Echo-certification-' + randomUUID();
  const ownerBox = mailbox('owner');
  const sessions = [[customer, base], [admin, base]];
  try {
    const ready = await (await app('/api/ready')).json();
    assert.equal(ready.status, 'ready');
    await join('company', ownerBox, admin, { workspaceName: 'Fictional Echo certification', slug: workspace });
    assert.equal((await (await app(base, admin)).json()).viewer.role, 'admin');
    const board = await (await app(base + '/boards', admin, {
      name: 'Feature requests', slug: 'requests', description: 'Disposable certification feedback', audience: 'public',
    })).json();
    await join('customer', customerBox, customer);
    assert.equal((await (await app(base, customer)).json()).viewer.role, 'customer');

    const title = 'Weekly feedback summary ' + run;
    const beforePost = await existing(ownerBox);
    const post = await (await app(base + '/posts', customer, {
      board: board.id, title, body: 'Fictional feedback for this certification only.', category: null, key: randomUUID(),
    })).json();
    const postPath = base + '/posts/' + post.id;
    assert.equal((await (await app(postPath, customer)).json()).post.title, title);
    assert.equal((await (await app(postPath + '?staff=1', customer)).json()).post.priority, undefined);
    await app(postPath + '/vote', customer, { active: true });
    assert.deepEqual(await (await app(postPath + '/status-email-preview', admin)).json(), { eligibleRecipients: 1 });
    await app(postPath + '/status-email-preview', customer, undefined, 404);
    const before = await existing(customerBox);
    const change = await (await app(postPath + '/triage', admin, {
      version: 1, status: 'planned', priority: 'normal', category: null, owner: null, tags: [], notifyCustomers: true,
    })).json();
    assert.equal(change.emailQueued, 1, 'The normal status change queues the verified customer');
    assert.equal(change.emailOutcome, 'queued');

    // Published requests queue work; the declared scheduled Lambda drains it.
    // Do not call the dispatch endpoint or the manual queue-processing action.
    const message = await received(customerBox, 'Feedback status changed', before,
      origin.origin + '/w/' + workspace + '/post/' + post.id);
    assert.ok(message.text.includes(title));
    // A customer's new post also alerts the team, so this workspace sends two emails.
    await received(ownerBox, 'New feedback from a customer', beforePost,
      origin.origin + '/w/' + workspace + '/staff/post/' + post.id);
    const delivery = await (await app(base + '/email-delivery', admin)).json();
    assert.equal(delivery.preview, false, 'Require the published scheduling path');
    assert.equal(delivery.scheduled, true);
    assert.deepEqual(delivery.counts, [{ state: 'accepted', count: 2 }]);
    assert.equal((await (await app(postPath, customer)).json()).post.status, 'planned');
    let databaseReference = `post:${post.id}`;
    if (reviewBrowser) {
      const secondBox = mailbox('second');
      const optedOutBox = mailbox('optedOut');
      const managerBox = mailbox('manager');
      const contributorBox = mailbox('contributor');
      const second = { cookie: '' }, optedOut = { cookie: '' }, reviewer = { cookie: '' }, contributor = { cookie: '' }, outsider = { cookie: '' };
      const outside = 'isolation-' + run;
      const outsiderBase = '/api/echo/' + outside;
      sessions.push([second, base], [optedOut, base], [reviewer, base], [contributor, base], [outsider, outsiderBase]);
      await join('customer', secondBox, second);
      await join('customer', optedOutBox, optedOut);
      await join('staff', managerBox, reviewer, {}, 'manager');
      await join('staff', contributorBox, contributor, {}, 'contributor');
      await join('company', ownerBox, outsider, { workspaceName: 'Fictional isolation workspace', slug: outside });
      const api = (path, actor, body, expected) => app(path.startsWith('/api/') ? path : base + path, actor, body, expected);
      const prefix = 'Reviewer ' + run.slice(0, 8);
      const review = await checkCandidateReview({ api, admin, manager: reviewer, contributor, customer, second, outsider, outsiderBase, board, prefix });
      const mailResult = await checkReviewerNotifications({
        api, review, manager: reviewer, customer, second, optedOut, customerBox, secondBox, optedOutBox,
        existing, received, portal: origin.origin + '/w/' + workspace,
        beforeTransition: canonical => reviewBrowser({ origin: origin.origin, cookie: reviewer.cookie, workspace, prefix, review, canonical }),
      });
      databaseReference = `candidate:${review.candidate.id}; release:${review.release.id}; canonical:${mailResult.canonical.id}; messages:${mailResult.mergeMail.map(row => row.id).join(',')}`;
    }
    return {
      database: { status: 'passed', reference: databaseReference },
      email: { status: 'passed', reference: `message:${message.id}` },
      scheduling: { status: 'passed', reference: `scheduled-status:${post.id}` },
      functions: { status: 'passed', reference: `scheduled-message:${message.id}` },
    };
  } finally {
    const logouts = await Promise.allSettled(sessions.map(([actor, path]) =>
      actor.cookie ? app(path + '/auth/logout', actor, {}) : undefined));
    if (logouts.some(result => result.status === 'rejected')) throw new Error('Disposable Echo sessions could not be cleaned up');
  }
}

export function reviewPostActions(api, manager, board, prefix) {
  const makePost = async (actor, title, boardId = board.id) => {
    const name = prefix + ' ' + title;
    const post = await (await api('/posts', actor, {
      board: boardId, title: name, body: 'Fictional feedback for the reviewer workflow.', category: null, key: randomUUID(),
    })).json();
    return { ...post, title: name, path: '/posts/' + post.id };
  };
  const staffDetail = async post => (await api(post.path + '?staff=1', manager)).json();
  const triage = async (post, status, notifyCustomers) => {
    const detail = (await staffDetail(post)).post;
    return (await api(post.path + '/triage', manager, {
      version: detail.version, status, priority: detail.priority, owner: detail.owner_id,
      category: detail.category_id, tags: detail.tags, notifyCustomers,
    })).json();
  };
  return { makePost, staffDetail, triage };
}

// Runs against Echo's normal API in an isolated workspace. The browser check
// reopens these same saved candidates through the staff and portal routes.
export async function checkCandidateReview({ api, admin, manager, contributor, customer, second, outsider, outsiderBase, board, prefix }) {
  const { makePost, staffDetail, triage } = reviewPostActions(api, manager, board, prefix);
  const candidate = await makePost(manager, 'Faster weekly summaries');
  const other = await makePost(manager, 'Batch notification controls');
  const zero = await makePost(manager, 'Zero-reach comparison');
  const first = await makePost(customer, 'Workshop submission one');
  const secondPost = await makePost(second, 'Workshop submission two');
  const restricted = await (await api('/boards', admin, {
    name: prefix + ' partners', slug: 'partners-' + randomUUID().slice(0, 8), description: 'Fictional restricted board', audience: 'custom',
  })).json();
  const restrictedPost = await makePost(manager, 'Private candidate source', restricted.id);
  for (const [post, actor] of [[first, customer], [secondPost, second]]) {
    await api(post.path + '/comments', actor, { body: 'Distinct fictional workshop discussion: ' + post.title, parent: null, internal: false });
  }
  await api(first.path + '/vote', second, { active: true });
  const originals = await Promise.all([first, secondPost].map(staffDetail));
  const evidencePath = candidate.path + '/evidence';
  const linked = async (id, kind = 'submission', active = true) => api(evidencePath, manager, { id, kind, linked: active });
  const sources = async () => (await (await api(evidencePath, manager)).json()).sources;
  await linked(first.id);
  await linked(secondPost.id);
  await linked(first.id);
  const observation = {
    id: randomUUID(), channel: 'Support call', summary: prefix + ' private support summary', sourceReference: 'Private case reference ' + prefix,
  };
  await api(evidencePath + '/capture', manager, observation);
  await api(evidencePath + '/capture', manager, observation);
  assert.deepEqual((await sources()).map(source => source.id).sort(), [first.id, secondPost.id, observation.id].sort());
  const captured = (await sources()).find(source => source.id === observation.id);
  assert.equal(captured.title, observation.summary);
  assert.equal(captured.channel, observation.channel);
  assert.equal(captured.sourceReference, observation.sourceReference);
  assert.ok(captured.author && Date.parse(captured.createdAt));
  await linked(observation.id, 'support', false);
  assert.equal((await sources()).length, 2);
  await linked(observation.id, 'support');
  assert.equal((await sources()).length, 3);
  const secondEvidence = other.path + '/evidence';
  const secondObservation = {
    id: randomUUID(), channel: 'Support inbox', summary: prefix + ' separate support insight',
  };
  await api(secondEvidence, manager, { id: secondPost.id, kind: 'submission', linked: true });
  await api(secondEvidence + '/capture', manager, secondObservation);
  const separate = (await (await api(secondEvidence, manager)).json()).sources;
  assert.deepEqual(separate.map(source => source.id).sort(), [secondPost.id, secondObservation.id].sort());
  assert.deepEqual((await sources()).map(source => source.id).sort(), [first.id, secondPost.id, observation.id].sort());
  await linked(restrictedPost.id);
  assert.equal((await sources()).length, 4);
  await linked(restrictedPost.id, 'submission', false);
  assert.deepEqual(await Promise.all([first, secondPost].map(staffDetail)), originals, 'Original posts, votes, authors, and discussions survive linking');
  await api(evidencePath, contributor, { id: first.id, kind: 'submission', linked: false }, 403);
  await api(evidencePath, customer, undefined, 404);
  await api(restrictedPost.path, customer, undefined, 404);
  await api(evidencePath + '/capture', customer, observation, 404);
  await api(outsiderBase + evidencePath, outsider, undefined, 404);

  const ranking = async (actor = manager) => (await (await api('/prioritization?q=' + encodeURIComponent(prefix), actor)).json());
  const initial = await ranking();
  const settings = initial.settings;
  assert.equal(initial.candidates.find(row => row.id === zero.id).score, null);
  const score = (post, actor, values, status = 200) => api(post.path + '/score', actor, {
    version: null, settingsVersion: settings.version, reach: 100, impact: 2, confidence: 80, effort: 4, ...values,
  }, status);
  await score(candidate, contributor, {}, 403);
  await score(candidate, customer, {}, 404);
  await score(candidate, manager, { effort: 0 }, 400);
  await score(candidate, manager, { effort: Infinity }, 400);
  await score(candidate, manager, { reach: -1 }, 400);
  await score(candidate, manager, { reach: 1.5 }, 400);
  await score(candidate, manager, { confidence: 101 }, 400);
  await score(candidate, manager, { impact: 4 }, 400);
  await score(candidate, manager, {});
  await score(other, manager, { reach: 90, impact: 1, confidence: 50, effort: 5 });
  await score(zero, manager, { reach: 0 });
  const sorted = (await ranking(contributor)).candidates.filter(row => row.rank !== null);
  assert.deepEqual(sorted.map(row => [row.id, row.rank, row.score.rice]), [[candidate.id, 1, '40'], [other.id, 2, '9'], [zero.id, 3, '0']]);
  await score(other, manager, { version: 1, reach: 500, confidence: 100, effort: 5 });
  assert.deepEqual((await ranking()).candidates.filter(row => row.rank).map(row => row.id), [other.id, candidate.id, zero.id]);
  await score(other, manager, { version: 2, reach: 90, impact: 1, confidence: 50, effort: 5 });
  await api('/prioritization', customer, undefined, 404);
  const isolated = await (await api(outsiderBase + '/prioritization', outsider)).json();
  assert(!isolated.candidates.some(row => [candidate.id, restrictedPost.id].includes(row.id)));

  await triage(restrictedPost, 'planned', false);
  const release = await (await api('/releases', manager, {
    title: prefix + ' release', body: 'Weekly summaries are available to the fictional team.', kind: 'improved', labels: [], posts: [first.id],
  })).json();
  await api('/releases/' + release.id + '/publication', manager, { version: 1, published: true });
  const published = (await (await api('/releases/' + release.id, customer)).json());
  assert.deepEqual(published.links, [{ id: first.id, title: first.title }]);
  for (const path of [candidate.path, '/posts?q=' + encodeURIComponent(prefix), '/roadmap', '/releases/' + release.id]) {
    const output = await (await api(path, customer)).text();
    for (const privateValue of [observation.summary, observation.sourceReference, observation.id, restrictedPost.id, '"rice"', '"sources"']) {
      assert(!output.includes(privateValue), 'Customer surfaces omit review context');
    }
  }
  await api('/export', customer, undefined, 404);
  const exported = await (await api('/export?q=' + encodeURIComponent(prefix), manager)).text();
  assert(!exported.includes(observation.summary) && !exported.includes(observation.id) && !exported.includes('RICE'));
  // The mail check runs alongside the core rehearsal in the disposable probe.
  return { candidate, other, zero, first, secondPost, restrictedPost, observation, release, triage, makePost, staffDetail };
}

export async function checkReviewerNotifications({
  api, review, manager, customer, second, optedOut, customerBox, secondBox, optedOutBox, existing, received, portal, beforeTransition,
}) {
  for (const actor of [customer, second]) {
    const optIn = await (await api('/email-preference', actor, { enabled: true })).json();
    assert.equal(optIn.enabled && optIn.verified, true, 'Each fictional submitter opted in and has a verified mailbox');
  }
  const optOut = await (await api('/email-preference', optedOut, { enabled: false })).json();
  assert.equal(optOut.enabled, false);
  assert.equal(optOut.verified, true);
  const canonical = await review.makePost(customer, 'Canonical duplicate decision');
  const duplicate = await review.makePost(second, 'Duplicate decision submission');
  const comments = [];
  for (const [post, actor] of [[canonical, customer], [duplicate, second]]) {
    const comment = await (await api(post.path + '/comments', actor, {
      body: 'Fictional feedback comment for ' + post.title, parent: null, internal: false,
    })).json();
    comments.push(comment.id);
  }
  await api(canonical.path + '/vote', second, { active: true });
  await api(duplicate.path + '/vote', optedOut, { active: true });
  const source = (await review.staffDetail(duplicate)).post;
  const destination = (await review.staffDetail(canonical)).post;
  assert.equal(source.votes + destination.votes, 4);
  await api(duplicate.path + '/merge', manager, { target: canonical.id, version: source.version, targetVersion: destination.version });
  const detail = (await (await api(duplicate.path, second)).json());
  assert.equal(detail.post.id, canonical.id);
  assert.equal(detail.post.votes, 3, 'The merge carries over three distinct votes, including the opted-out voter');
  assert.deepEqual(detail.discussion.map(comment => comment.id).sort(), comments.sort());
  const previewPath = canonical.path + '/status-email-preview';
  assert.deepEqual(await (await api(previewPath, manager)).json(), { eligibleRecipients: 2 });
  await api(previewPath, optedOut, undefined, 404);
  await beforeTransition?.(canonical);
  const before = await Promise.all([existing(customerBox), existing(secondBox), existing(optedOutBox)]);
  assert.deepEqual(await review.triage(canonical, 'planned', true),
    { id: canonical.id, emailQueued: 2, emailOutcome: 'queued' });
  const mergeMail = await Promise.all([customerBox, secondBox].map((box, index) =>
    received(box, 'Feedback status changed', before[index], portal + '/post/' + canonical.id)));
  for (const message of mergeMail) {
    assert.ok(message.text.includes(canonical.title));
    assert.ok(!message.text.includes(duplicate.id));
  }
  assert.deepEqual(await existing(optedOutBox), before[2], 'The opted-out voter received no status email');
  for (const actor of [customer, second]) {
    const notices = (await (await api('/notices', actor)).json());
    assert(notices.some(notice => notice.event === 'status' && notice.post_id === canonical.id));
  }

  // The independent customer requests stay distinct. Release and status use
  // the public request while the evidence remains attached to its candidate.
  const first = review.first;
  const beforeStatus = await Promise.all([existing(customerBox), existing(secondBox)]);
  assert.equal((await review.triage(first, 'complete', true)).emailQueued, 2);
  const messages = await Promise.all([customerBox, secondBox].map((box, index) =>
    received(box, 'Feedback status changed', beforeStatus[index], portal + '/post/' + first.id)));
  for (const { text, html } of messages) {
    const contents = text + html.join('');
    for (const secret of [review.observation.summary, review.observation.sourceReference, review.observation.id, review.candidate.id]) {
      assert(!contents.includes(secret), 'Status email omitted internal review context');
    }
  }
  assert.equal((await (await api(first.path, customer)).json()).post.status, 'complete');
  return { canonical, mergeMail };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browserPath = '/clone-browser.mjs';
  const reviewBrowser = process.env.NEANDER_CERTIFICATION_BROWSER_PROFILE
    ? (await import(browserPath)).checkHostedCandidateReview : undefined;
  const env = process.env;
  // The runner looks for these names in this file and supplies each inbox.
  const people = {
    owner: { address: env.NEANDER_CERTIFICATION_OWNER_INBOX, token: env.NEANDER_CERTIFICATION_OWNER_MAIL_TOKEN },
    second: { address: env.NEANDER_CERTIFICATION_SECOND_INBOX, token: env.NEANDER_CERTIFICATION_SECOND_MAIL_TOKEN },
    optedOut: { address: env.NEANDER_CERTIFICATION_OPTED_OUT_INBOX, token: env.NEANDER_CERTIFICATION_OPTED_OUT_MAIL_TOKEN },
    manager: { address: env.NEANDER_CERTIFICATION_MANAGER_INBOX, token: env.NEANDER_CERTIFICATION_MANAGER_MAIL_TOKEN },
    contributor: { address: env.NEANDER_CERTIFICATION_CONTRIBUTOR_INBOX, token: env.NEANDER_CERTIFICATION_CONTRIBUTOR_MAIL_TOKEN },
  };
  const checks = await certify({ origin: env.NEANDER_CERTIFICATION_ORIGIN,
    inbox: env.NEANDER_CERTIFICATION_INBOX, mailToken: env.NEANDER_CERTIFICATION_MAIL_TOKEN, people, reviewBrowser });
  await writeFile(process.argv[2], JSON.stringify(checks));
}
