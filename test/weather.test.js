const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { weatherAdj, describeWeather } = require('../site/model');

const app = fs.readFileSync(path.join(__dirname, '..', 'site', 'app.js'), 'utf8');

test('Allianz Arena stays outdoors even though the feed calls it a dome', () => {
  const line = app.split('\n').find(row => row.includes('FC Bayern Munich Stadium'));
  assert.ok(line);
  assert.match(line, /'open'/);
  assert.doesNotMatch(line, /dome/);
  assert.match(line, /Allianz Arena/);
});

test('the weather page is a real view and reuses the kickoff forecast', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'site', 'index.html'), 'utf8');
  assert.match(html, /data-view="weather"/);
  assert.match(html, /id="view-weather"/);
  assert.match(app, /function renderWeather/);
  assert.match(app, /loadWeather\(week\)/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'site', 'styles.css'), 'utf8');
  assert.match(css, /\.wx-card/);
  assert.match(css, /max-width: 600px[\s\S]*\.wx-card/);
});

function forecast(over) {
  return { status: 'ok', wind: 8, gust: 12, precip: 0, snow: 0, pop: 10, temp: 55, ...over };
}

test('wind, rain, snow, and extreme cold are the same flags the model applies', () => {
  const game = { id: 'g' };
  const wind = weatherAdj(game, { g: forecast({ wind: 18, gust: 24 }) });
  assert.ok(wind.tags.some(tag => tag.startsWith('Wind 18')));
  assert.ok(wind.pass < 1);
  assert.match(describeWeather(wind), /passing and receiving about \d+% lower/);

  const rain = weatherAdj(game, { g: forecast({ precip: 0.1, pop: 60 }) });
  assert.ok(rain.tags.includes('Rain'));
  assert.ok(rain.fl > 1);
  assert.match(describeWeather(rain), /fumble risk higher/);

  const snow = weatherAdj(game, { g: forecast({ snow: 1, precip: 0.2, pop: 80, temp: 28 }) });
  assert.ok(snow.tags.includes('Heavy snow'));

  const cold = weatherAdj(game, { g: forecast({ temp: 18, wind: 5 }) });
  assert.ok(cold.tags.some(tag => tag.startsWith('Cold')));
  assert.match(describeWeather(cold), /passing and receiving/);

  const calm = weatherAdj(game, { g: forecast({}) });
  assert.deepEqual(calm.tags, []);
  assert.equal(describeWeather(calm), 'No weather adjustment.');
});
