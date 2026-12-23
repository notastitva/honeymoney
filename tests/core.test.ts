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
import { renderRouteDirectoryHtml } from '../src/shared/routeDirectory.ts';
import { PHASE_CHECKLISTS } from '../src/data/tripData.js';
import {
  inferVaultCategoryFromFilename,
  inferVaultCategoryFromScan,
} from '../src/shared/docVault.ts';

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
    assert.equal(istToUtcIcs(2027, 3, 6, 10, 0), '20270306T043000Z');
  });

  it('escapes ICS special characters and folds lines > 73 chars', () => {
    assert.equal(escapeIcsText('a, b; c\\d\ne'), 'a\\, b\\; c\\\\d\\ne');
    const folded = foldIcsLine('DESCRIPTION:' + 'x'.repeat(120));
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

describe('PHASE_CHECKLISTS', () => {
  it('groups into pre, mid, and end phases with zero duplicate IDs and valid checkTypes', () => {
    assert.deepEqual(
      PHASE_CHECKLISTS.map((p) => p.id),
      ['pre', 'mid', 'end']
    );
    const seen = new Set<string>();
    const validTypes = new Set(['master', 'packing', 'day-item']);
    let total = 0;
    for (const phase of PHASE_CHECKLISTS) {
      for (const group of phase.groups) {
        for (const item of group.items) {
          assert.ok(!seen.has(item.id), `Duplicate checklist id: ${item.id}`);
          seen.add(item.id);
          assert.ok(validTypes.has(item.checkType), `Invalid checkType for ${item.id}`);
          assert.ok(item.text.trim().length > 0);
          total++;
        }
      }
    }
    assert.equal(total, 36);
  });
});

describe('docVault category inference', () => {
  it('classifies filenames offline accurately', () => {
    assert.equal(inferVaultCategoryFromFilename('Lakshadweep_Entry_Permit_2027.pdf'), 'permit');
    assert.equal(inferVaultCategoryFromFilename('FLY91_Boarding_Pass.png'), 'boarding_pass');
    assert.equal(inferVaultCategoryFromFilename('Assagao_Hotel_Voucher.pdf'), 'hotel');
    assert.equal(inferVaultCategoryFromFilename('Aadhaar_Copy.jpg'), 'id_proof');
    assert.equal(inferVaultCategoryFromFilename('notes.pdf'), 'other');
  });

  it('refines category from extracted scan results', () => {
    assert.equal(
      inferVaultCategoryFromScan({ fields: [{ key: 'permit_number' }] }, 'other'),
      'permit'
    );
    assert.equal(
      inferVaultCategoryFromScan({ fields: [{ key: 'pnr_gox_agx' }] }, 'other'),
      'boarding_pass'
    );
    assert.equal(
      inferVaultCategoryFromScan({ fields: [{ key: 'goa_stay' }] }, 'other'),
      'hotel'
    );
    assert.equal(inferVaultCategoryFromScan(null, 'id_proof'), 'id_proof');
  });
});
