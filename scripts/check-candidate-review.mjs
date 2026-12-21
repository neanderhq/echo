import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { galleryBrowser } from './gallery-browser.mjs';
import { expect } from '@playwright/test';
import { candidateReviewJourney } from '../.neander/certify-browser.mjs';
import { pathToFileURL } from 'node:url';
import { checkCandidateReview } from '../.neander/certify.mjs';
import { client, demoPassword } from './check-feedback.mjs';

export async function checkCandidateReviewLocally(origin) {
  const manager = client(origin), contributor = client(origin), customer = client(origin), second = client(origin);
  const outsider = client(origin, 'northstar');
  // These fixture users share one workspace admission slot without a trusted client address.
  await manager.logIn('admin@lumen.example');
  await contributor.logIn('sam@lumen.example');
  await customer.logIn('alex@customer.example');
  await outsider.logIn('outsider@northstar.example');
  const { members } = await manager.get('members?q=sam%40lumen.example');
  const sam = members[0];
  assert(sam?.active, 'Expected the active fictional contributor account');
  if (sam.role !== 'contributor') {
    await manager.post('members/' + sam.id, { version: sam.version, role: 'contributor', active: true });
    await contributor.logIn('sam@lumen.example');
  }
  assert.equal((await contributor.get('')).viewer.role, 'contributor');
  const prefix = 'Review b3d620a9';
  await second.post('auth/signup', { name: 'Fictional reviewer', email: randomUUID() + '@reviewer.example', password: 'fictional-reviewer-password' });
  const board = (await manager.get('')).boards.find(item => item.slug === 'features');
  const api = async (path, actor, value, status = 200) => {
    const { response, result } = await actor.request(path.startsWith('~') ? path.slice(2) : path.slice(1),
      { method: value === undefined ? 'GET' : 'POST', value, status });
    return new Response(Buffer.isBuffer(result) ? result : JSON.stringify(result), { status, headers: response.headers });
  };
  const review = await checkCandidateReview({ api, admin: manager, manager, contributor, customer, second, outsider, outsiderBase: '~', board, prefix });
  await mkdir('test-results', { recursive: true });
  const browser = await galleryBrowser();
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
      const page = await browser.newPage({ viewport, baseURL: origin });
      await page.goto(origin + '/w/lumen/staff');
      await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Email').fill('admin@lumen.example');
      await dialog.getByLabel('Password').fill(demoPassword);
      await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByRole('button', { name: /Account menu for/ })).toBeVisible();
      const outcomes = {};
      await candidateReviewJourney(page, (name, passed) => { outcomes[name] = passed; }, { workspace: 'lumen', prefix, review });
      assert(Object.values(outcomes).every(Boolean));
      await page.goto(origin + '/w/lumen/staff/prioritization');
      await page.getByLabel('Search candidates').fill(prefix);
      await page.getByRole('link', { name: review.candidate.title }).waitFor();
      await page.screenshot({ path: 'test-results/prioritization-' + viewport.width + '.png' });
      await page.goto(origin + '/w/lumen/staff/post/' + review.candidate.id);
      await page.getByText('3 distinct sources', { exact: false }).waitFor();
      await page.screenshot({ path: 'test-results/candidate-evidence-' + viewport.width + '.png' });
      // Restore the starting comparison before testing the second viewport.
      const current = (await manager.get('prioritization?q=' + encodeURIComponent(prefix))).candidates.find(row => row.id === review.other.id);
      await manager.post('posts/' + review.other.id + '/score', {
        version: current.score.version, settingsVersion: current.score.settings.version, reach: 90, impact: 1, confidence: 50, effort: 5,
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  const settings = (await manager.get('prioritization')).settings;
  // Reconfirm only when the period, unit or scale really changes.
  const same = await manager.post('prioritization/settings', settings);
  assert.equal(same.settings.version, settings.version);
  const change = await manager.post('prioritization/settings', {
    ...settings, period: 'per month', effortUnit: 'person-days',
  });
  assert.equal(change.settings.version, settings.version + 1);
  const rows = (await manager.get('prioritization?q=' + encodeURIComponent(prefix))).candidates;
  const prior = rows.find(row => row.id === review.candidate.id);
  assert.equal(prior.rank, null);
  assert.equal(prior.score.rice, '40');
  assert.equal(prior.score.settings.period, settings.period);
  await manager.post('posts/' + prior.id + '/score', {
    version: prior.score.version, settingsVersion: settings.version, reach: 100, impact: 2, confidence: 80, effort: 4,
  }, 409);
  const valid = await manager.post('posts/' + prior.id + '/score', {
    version: prior.score.version, settingsVersion: change.settings.version, reach: 100, impact: 2, confidence: 0, effort: 4,
  });
  assert.equal(valid.saved, true);
  const ranked = (await manager.get('prioritization?q=' + encodeURIComponent(prefix))).candidates.find(row => row.id === prior.id);
  assert.equal(ranked.rank, 1);
  assert.equal(ranked.score.rice, '0');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await checkCandidateReviewLocally(process.argv[2]);
  console.log('Candidate review passed');
}
