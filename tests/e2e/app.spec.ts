import AxeBuilder from '@axe-core/playwright';
import { denyMicrophone, expect, test } from './fixtures';

test.describe('finding the note', () => {
  test('starts on a wrong note, follows the advice, and locks the note in once held', async ({ app }) => {
    await expect(app.note).toHaveText('A3');
    await app.begin();
    await expect(app.advice).toHaveText('Sing any note');

    await app.sing(-3);
    await expect(app.advice).toHaveText('Go up ↑');
    await app.sing(0, 2.5); // slide up onto the note
    await expect(app.advice).toHaveText('Up a little ↑');
    await expect(app.advice).toHaveText('Got it ✓');
    await expect(app.found).toHaveText('1');
    await expect(app.panel).toHaveClass(/\blocked\b/);
    await expect(app.next).toHaveClass(/\bready\b/);
    await expect(app.announce).toHaveText('Got it: A3');
  });

  test('says to go down when too high, a little when close', async ({ app }) => {
    await app.begin();
    await app.sing(4);
    await expect(app.advice).toHaveText('Go down ↓');
    await app.sing(0.4);
    await expect(app.advice).toHaveText('Down a little ↓');
  });

  test('goes back to waiting when you stop singing', async ({ app }) => {
    await app.begin();
    await app.sing(-2);
    await expect(app.advice).toHaveText('Go up ↑');
    await app.sing(null);
    await expect(app.advice).toHaveText('Sing any note');
    await expect(app.found).toHaveText('0');
  });
});

test.describe('the next note', () => {
  test('is a different note in the voice’s range, and starts afresh', async ({ app }) => {
    await app.begin();
    await app.sing(0);
    await expect(app.advice).toHaveText('Got it ✓');

    const before = await app.target();
    await app.next.click();
    const after = await app.target();
    expect(after).not.toBe(before);
    expect(after).toBeGreaterThanOrEqual(48);
    expect(after).toBeLessThanOrEqual(67);
    await expect(app.announce).toHaveText(`Find ${(await app.note.textContent()) ?? ''}`);
    await expect(app.panel).not.toHaveClass(/\blocked\b/);
    await expect(app.found).toHaveText('1');
  });

  test('comes from the range of the voice chosen', async ({ app }) => {
    await app.begin();
    await app.voice.selectOption('low');
    for (let i = 0; i < 5; i++) {
      const note = await app.target();
      expect(note).toBeGreaterThanOrEqual(40);
      expect(note).toBeLessThanOrEqual(60);
      await app.next.click();
    }
  });

  test('comes with N on a keyboard', async ({ app, isMobile }) => {
    test.skip(isMobile, 'Phones have no keyboard');
    await app.begin();
    const before = await app.target();
    await app.key('n');
    expect(await app.target()).not.toBe(before);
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

test('meets WCAG 2.1 AA, before, while and after singing', async ({ app }) => {
  const scan = () =>
    new AxeBuilder({ page: app.page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect((await scan()).violations).toEqual([]);
  await app.begin();
  await app.sing(-3);
  await expect(app.advice).toHaveText('Go up ↑');
  expect((await scan()).violations).toEqual([]);
  await app.sing(0);
  await expect(app.advice).toHaveText('Got it ✓');
  expect((await scan()).violations).toEqual([]);
});
