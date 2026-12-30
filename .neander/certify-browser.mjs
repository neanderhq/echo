import assert from 'node:assert/strict';

export async function candidateReviewJourney(page, check, { workspace, prefix, review, canonical }) {
  const ok = (name, condition) => {
    check(name, Boolean(condition));
    assert(condition, name);
  };
  const root = '/w/' + workspace;
  await page.goto(root + '/staff/prioritization');
  await page.getByLabel('Search ideas').fill(prefix);
  const candidates = page.getByRole('region', { name: 'Ideas by score' });
  const row = title => candidates.getByRole('row').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  // A phone hides some columns and shows the rank under the title, so a row is read as a whole.
  const ranked = (item, rank) => item.filter({ has: page.locator('td:first-child', { hasText: new RegExp('^' + rank + '$') }) }).waitFor();
  const reads = async (item, numbers) => {
    const cells = (await item.locator('td').allTextContents()).map(text => text.trim());
    return numbers.every((text, index) => cells[index + 2] === text) && await item.getByText(numbers.at(-1), { exact: true }).last().isVisible();
  };
  const candidate = row(review.candidate.title);
  const other = row(review.other.title);
  await ranked(candidate, 1);
  await ranked(other, 2);
  ok('rice-impact-effort-and-workings', await reads(candidate, ['100', 'Medium (2)', '80%', '4', '40'])
    && await page.getByRole('region', { name: 'How the score works' }).getByText('person-weeks').isVisible()
    && await reads(other, ['90', 'Low (1)', '50%', '5', '9']));
  ok('valid-zero-is-ranked', await reads(row(review.zero.title), ['0', 'Medium (2)', '80%', '4', '0']));

  await other.getByRole('button', { name: 'More actions for ' + review.other.title }).click();
  await page.getByRole('menuitem', { name: 'Edit score', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel(/Reach/).fill('900');
  await form.getByLabel(/Effort/).fill('0');
  await form.getByRole('button', { name: 'Save score' }).click();
  await form.getByRole('alert').getByText(/Effort|effort/).waitFor();
  ok('zero-effort-rejected', await form.isVisible());
  await form.getByLabel(/Effort/).fill('5');
  await form.getByRole('button', { name: 'Save score' }).click();
  await ranked(other, 1);
  ok('recomputed-after-save', await reads(other, ['900', 'Low (1)', '50%', '5', '90']));
  await page.reload();
  await ranked(other, 1);
  ok('rank-and-values-persist', await reads(other, ['900', 'Low (1)', '50%', '5', '90']));

  await candidate.getByRole('link', { name: review.candidate.title }).click();
  await page.getByText('3 distinct sources', { exact: false }).waitFor();
  const source = page.getByRole('link', { name: review.first.title, exact: true });
  ok('evidence-links-to-original', await source.getAttribute('href') === root + '/staff/post/' + review.first.id);
  ok('support-channel-and-reference', await page.getByText(review.observation.summary, { exact: true }).isVisible()
    && await page.getByText(review.observation.sourceReference, { exact: true }).isVisible());
  await page.getByRole('button', { name: 'Unlink ' + review.observation.summary }).click();
  await page.getByText('2 distinct sources', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Link support observation', exact: true }).click();
  await form.getByLabel('Search support observations').fill(review.observation.summary);
  await form.getByRole('button', { name: 'Link ' + review.observation.summary, exact: true }).click();
  await form.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByText('3 distinct sources', { exact: false }).waitFor();
  await page.reload();
  await page.getByText('3 distinct sources', { exact: false }).waitFor();
  ok('independent-sources-restored-after-reload', await source.isVisible() && await page.getByText(review.observation.summary, { exact: true }).isVisible());
  ok('staff-page-fits-viewport', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.goto(root + '/changelog/' + review.release.id);
  await page.getByRole('link', { name: review.first.title, exact: true }).waitFor();
  ok('release-links-public-request-without-evidence', await page.getByText(review.observation.summary, { exact: true }).count() === 0);

  if (canonical) {
    await page.goto(root + '/staff/post/' + canonical.id);
    await page.getByRole('button', { name: 'Edit details' }).click();
    await form.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Planned', exact: true }).click();
    const count = form.getByText('2 people get an email.', { exact: true });
    await count.waitFor();
    ok('merged-status-email-preview-counts-only-eligible-voters', await count.isVisible());
    await form.getByRole('button', { name: 'Cancel' }).click();
  }
}

export async function checkHostedCandidateReview({ origin, cookie, ...fixture }) {
  const runtime = '/certification-browser/probe.mjs';
  const { verifyBrowser } = await import(runtime);
  return verifyBrowser({ origin, cookie, scenario: 'echo-paid-usability-review' },
    (page, check) => candidateReviewJourney(page, check, fixture));
}
