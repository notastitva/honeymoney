import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGoogleCalendarUrl,
  buildIcsCalendarText,
  escapeIcsText,
  foldIcsLine,
  istToUtcIcs,
} from '../src/core/calendar.ts';
import {
  escapeHtml,
  formatCapBadge,
  formatINR,
  parseActualValue,
  sanitizePhoneForTel,
} from '../src/core/format.ts';
import { base64UrlToBytes, bytesToBase64Url, extractCodeToken } from '../src/core/syncCodec.ts';
import { renderRouteDirectoryHtml } from '../src/shared/routeDirectory.ts';

describe('format helpers', () => {
  it('escapes HTML special characters', () => {
    assert.equal(escapeHtml('<script>"x\'&'), '&lt;script&gt;&quot;x&#39;&amp;');
  });

  it('formats INR with Indian numbering', () => {
    assert.equal(formatINR(160000), '₹1,60,000');
    assert.equal(formatINR(-2500), '-₹2,500');
  });

  it('parses actual input strings safely', () => {
    assert.equal(parseActualValue('₹1,250.6'), 1251);
    assert.equal(parseActualValue(''), null);
    assert.equal(parseActualValue(null), null);
  });

  it('formats budget cap badges', () => {
    assert.equal(formatCapBadge(160000), '₹1.6L Cap');
    assert.equal(formatCapBadge(200000), '₹2L Cap');
    assert.equal(formatCapBadge(85000), '₹85k Cap');
  });

  it('sanitizes phone numbers for tel: links', () => {
    assert.equal(sanitizePhoneForTel('+91 98765 43210'), '+919876543210');
    assert.equal(sanitizePhoneForTel('12345'), '');
  });
});

describe('calendar helpers', () => {
  it('converts IST timestamps accurately to UTC ICS format', () => {
    // 2027-03-06 10:00 IST == 2027-03-06 04:30 UTC
    assert.equal(istToUtcIcs(2027, 3, 6, 10, 0), '20270306T043000Z');
  });

  it('escapes ICS special characters and folds lines > 73 chars', () => {
    assert.equal(escapeIcsText('a, b; c\\d\ne'), 'a\\, b\\; c\\\\d\\ne');
    const longLine = 'DESCRIPTION:' + 'x'.repeat(120);
    const folded = foldIcsLine(longLine);
    const parts = folded.split('\r\n');
    assert.ok(parts.length >= 2);
    assert.ok(parts[0].length <= 73);
    assert.ok(parts[1].startsWith(' '));
  });

  it('builds valid ICS calendar and Google Calendar URLs', () => {
    const ev = {
      id: 'leg1',
      summary: 'Flight DEL -> GOX',
      location: 'DEL T3',
      description: 'Bring photo ID',
      start: [2027, 3, 6, 9, 0] as [number, number, number, number, number],
      end: [2027, 3, 6, 11, 30] as [number, number, number, number, number],
      alarms: ['-PT2H'],
    };
    const ics = buildIcsCalendarText([ev]);
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /DTSTART:20270306T033000Z/);
    assert.match(ics, /BEGIN:VALARM/);
    assert.match(ics, /END:VCALENDAR\r\n$/);

    const url = buildGoogleCalendarUrl(ev);
    assert.ok(url.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE'));
    assert.ok(url.includes('dates=20270306T033000Z%2F20270306T060000Z'));
  });
});

describe('syncCodec helpers', () => {
  it('round-trips base64url bytes cleanly', () => {
    const sample = new Uint8Array([0, 1, 2, 250, 251, 255]);
    const encoded = bytesToBase64Url(sample);
    assert.equal(encoded.includes('='), false);
    assert.equal(encoded.includes('+'), false);
    assert.equal(encoded.includes('/'), false);
    assert.deepEqual(base64UrlToBytes(encoded), sample);
  });

  it('extracts tokens from URLs and prefixed codes', () => {
    assert.equal(extractCodeToken('https://example.com/#sync=abc%2D123&x=1'), 'abc-123');
    assert.equal(extractCodeToken('HONEYMOON27- xyz 789'), 'xyz789');
    assert.equal(extractCodeToken('   '), '');
  });
});

describe('routeDirectory helper', () => {
  it('escapes stop titles and renders empty fallback state', () => {
    assert.match(renderRouteDirectoryHtml([]), /No stops in this selection/);
    const html = renderRouteDirectoryHtml(
      [
        {
          id: 's1',
          day: 1,
          slot: 'Morning',
          time: '10:00',
          title: '<Cafe & Bar>',
          mapQuery: 'Cafe Goa',
          est: 1200,
          actual: null,
          checked: true,
        },
      ],
      { interactive: true }
    );
    assert.ok(html.includes('&lt;Cafe &amp; Bar&gt;'));
    assert.ok(html.includes('data-upgrade-action="map-focus-stop"'));
    assert.ok(html.includes('is-done'));
  });
});
