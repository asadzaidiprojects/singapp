import AxeBuilder from '@axe-core/playwright';
import { denyMicrophone, expect, test } from './fixtures';

test.describe('finding the target', () => {
  test('starts on a wrong note, is shown the way, and locks the note in once held', async ({ app }) => {
    await expect(app.noteLabel).toHaveText('Target');
    await expect(app.note).toHaveText('A3');
    await app.begin();
    await app.auto.uncheck(); // stay on the found note, to look at it
    await expect(app.advice).toHaveText('Sing toward A3');

    await app.sing(54); // F♯3, three semitones low
    await expect(app.advice).toHaveText('3.0 semitones low — go up ↑');
    await expect(app.youNote).toHaveText('F♯3');
    await expect(app.score).toHaveText('0');

    await app.sing(57, 2.5); // slide up to A3
    await expect(app.trend).toHaveText('Getting closer — keep going');
    await expect(app.advice).toHaveText(/^Nailed it! ✓ Found it in \d+\.\d s$/);
    await expect(app.score).toHaveText('1');
    await expect(app.hold).toHaveAttribute('aria-valuenow', '100');
    await expect(app.rollPanel).toHaveClass(/\bwin\b/);
    await expect(app.announce).toHaveText(/^Nailed it: A3 in \d+\.\d seconds$/);
    await expect(app.trend).toHaveText('Press N or 🎲 for a new note');
  });

  test('says to go down when sharp, and in cents when under a semitone off', async ({ app }) => {
    await app.target.selectOption('60'); // C4
    await app.begin();
    await app.sing(60.4);
    await expect(app.advice).toHaveText(/^(39|40|41)¢ high — go down ↓$/);
    await expect(app.youNote).toHaveText('C4');
  });

  test('moving away from the target says so', async ({ app }) => {
    await app.begin();
    await app.sing(56);
    await expect(app.advice).toHaveText('1.0 semitones low — go up ↑');
    await app.sing(52, 2.5);
    await expect(app.trend).toHaveText('Moving away — wrong way');
  });

  test('the tolerance decides what counts as in tune', async ({ app }) => {
    await app.target.selectOption('60');
    await app.begin();
    await app.sing(60.25);
    await expect(app.advice).toHaveText(/¢ high — go down ↓$/);
    await app.tolerance.fill('30');
    await expect(app.toleranceLabel).toHaveText('±30¢');
    await expect(app.advice).toHaveText(/^(That’s it — hold it…|Nailed it! .*)$/);
  });
});

test.describe('after finding the note', () => {
  test('moves on to a new note by itself, counting down on the Next button', async ({ app }) => {
    await expect(app.auto).toBeChecked();
    await app.begin();
    await app.sing(57);
    await expect(app.advice).toHaveText(/^Nailed it!/);
    await expect(app.trend).toHaveText('Next note coming up…');
    await expect(app.next).toHaveClass(/\bcounting\b/);
    await expect(app.target).not.toHaveValue('57');
    await expect(app.next).not.toHaveClass(/\bcounting\b/);
    await expect(app.rollPanel).not.toHaveClass(/\bwin\b/);
    await expect(app.score).toHaveText('1');
  });

  test('stays on the note with Auto next off', async ({ app }) => {
    await app.begin();
    await app.auto.uncheck();
    await app.sing(57);
    await expect(app.advice).toHaveText(/^Nailed it!/);
    await app.page.waitForTimeout(2500); // longer than the countdown would take
    await expect(app.target).toHaveValue('57');
    await expect(app.next).not.toHaveClass(/\bcounting\b/);
  });

  test('celebrates without movement for people who ask for less', async ({ app }) => {
    await app.page.emulateMedia({ reducedMotion: 'reduce' });
    await app.begin();
    await app.sing(57);
    await expect(app.advice).toHaveText(/^Nailed it!/);
    await expect(app.target).not.toHaveValue('57');
  });
});

test.describe('choosing the target', () => {
  test('New note picks a different note in the voice’s range', async ({ app }) => {
    await app.begin();
    for (let i = 0; i < 5; i++) {
      const before = await app.targetNote();
      await app.next.click();
      const after = await app.targetNote();
      expect(after).not.toBe(before);
      expect(after).toBeGreaterThanOrEqual(48);
      expect(after).toBeLessThanOrEqual(67);
    }
    await app.voice.selectOption('low');
    const low = await app.targetNote();
    expect(low).toBeGreaterThanOrEqual(40);
    expect(low).toBeLessThanOrEqual(60);
  });

  test('a new note starts a new try', async ({ app }) => {
    await app.begin();
    await app.auto.uncheck();
    await app.sing(57);
    await expect(app.advice).toHaveText(/^Nailed it!/);
    await app.next.click();
    await expect(app.advice).not.toHaveText(/^Nailed it!/);
    await expect(app.rollPanel).not.toHaveClass(/\bwin\b/);
    await expect(app.score).toHaveText('1');
  });

  test('clicking the target’s row on the roll clears it, and clicking again sets it', async ({ app }) => {
    await app.begin();
    const box = await app.roll.boundingBox();
    if (!box) throw new Error('No roll');
    // The roll is centred on the target while nothing is sung.
    await app.roll.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect(app.target).toHaveValue('');
    await expect(app.noteLabel).toHaveText('Nearest note');
    await app.roll.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect(app.target).toHaveValue('57');
  });

  test('with no target, it measures against the nearest note', async ({ app }) => {
    await app.target.selectOption('');
    await expect(app.noteLabel).toHaveText('Nearest note');
    await expect(app.scoreLabel).toHaveText('in tune (last 8 s)');
    await expect(app.play).toBeDisabled();
    await app.begin();
    await app.sing(69.03); // A4, 3¢ sharp
    await expect(app.note).toHaveText('A4');
    await expect(app.advice).toHaveText('In tune ✓');
    await expect(app.score).toHaveText('100%');
  });
});

test.describe('keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have no keyboard');

  test('N picks a new note', async ({ app }) => {
    await app.begin();
    const before = await app.targetNote();
    await app.key('n');
    expect(await app.targetNote()).not.toBe(before);
  });
});

test('says so when the microphone is refused, and lets you try again', async ({ page }) => {
  await denyMicrophone(page);
  await page.goto('./');
  await page.getByRole('button', { name: 'Start singing' }).click();
  await expect(page.locator('#error')).toHaveText(
    "Couldn't open the microphone (Permission denied). Allow microphone access for this page and try again.",
  );
  await expect(page.getByRole('button', { name: 'Start singing' })).toBeEnabled();
});

test('only the app’s own files may load (Content Security Policy)', async ({ page }) => {
  await page.goto('./');
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("script-src 'self'");
  expect(policy).toContain("connect-src 'none'");
});

test('meets WCAG 2.1 AA, before and after singing', async ({ app }) => {
  const scan = () =>
    new AxeBuilder({ page: app.page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect((await scan()).violations).toEqual([]);
  await app.begin();
  await app.sing(54);
  await expect(app.advice).toHaveText('3.0 semitones low — go up ↑');
  expect((await scan()).violations).toEqual([]);
  await app.sing(57);
  await expect(app.advice).toHaveText(/^Nailed it!/);
  expect((await scan()).violations).toEqual([]);
});
