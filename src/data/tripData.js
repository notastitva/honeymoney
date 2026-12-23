export const EXPERIENCE_FILTERS = [
  { id: 'all', label: 'All Stops' },
  { id: 'cafes', label: 'Cafes & Food' },
  { id: 'sunset', label: 'Sunset & Beach' },
  { id: 'nightlife', label: 'Nightlife & Casino' },
  { id: 'scuba', label: 'Scuba & Lagoon' },
  { id: 'bioluminescence', label: 'Bioluminescence' }
];

export const CLIMATE_MODES = {
  goa: 'North Goa 31°C · Sunny',
  agatti: 'Agatti 30°C · Calm Breeze'
};

export const LIVE_WEATHER_COORDS = {
  goa: { lat: 15.59, lon: 73.76, label: 'North Goa' },
  agatti: { lat: 10.86, lon: 72.19, label: 'Agatti' }
};

export const PAYMENT_MODE_ORDER = ['prepaid', 'goa_upi', 'island_cash'];
export const PAYMENT_MODE_LABELS = {
  prepaid: 'Pre-Paid',
  goa_upi: 'Goa UPI',
  island_cash: 'Island Cash'
};
export const PAYMENT_MODE_CSV_LABELS = {
  prepaid: 'Already Paid Online (Pre-Paid)',
  goa_upi: 'On-Trip UPI / Card (Goa)',
  island_cash: 'Lakshadweep Cash'
};

export const DEFAULT_PREPAID_IDS = {
  stay_goa: true,
  stay_agatti: true,
  stay_atoll: true,
  d1_s1: true,
  d4_s1: true,
  d6_s1: true,
  d8_s2: true,
  d8_s3: true
};

export const DEFAULT_ISLAND_CASH_IDS = {
  d5_s1: true,
  d5_s2: true,
  d7_s3: true
};

export const SPEND_CATEGORIES = [
  { id: 'stays', label: 'Stays (7 Nights)', barClass: '' },
  { id: 'flights', label: 'Flights & Airport Transit', barClass: '' },
  { id: 'dining', label: 'Cafes, Dining & Bar', barClass: 'is-amber' },
  { id: 'activities', label: 'Activities & Nightlife', barClass: 'is-amber' },
  { id: 'transit', label: 'Island Boats & Extras', barClass: 'is-stone' }
];

export const ITEM_CATEGORY_MAP = {
  stay_goa: 'stays',
  stay_agatti: 'stays',
  stay_atoll: 'stays',
  d1_s1: 'flights',
  d4_s1: 'flights',
  d8_s2: 'flights',
  d8_s3: 'flights',
  d1_s2: 'dining',
  d1_s4: 'dining',
  d2_s1: 'dining',
  d2_s3: 'dining',
  d2_s4: 'dining',
  d3_s1: 'dining',
  d3_s2: 'dining',
  d3_s3: 'dining',
  d4_s2: 'dining',
  d7_s2: 'dining',
  d7_s3: 'dining',
  d1_s3: 'activities',
  d2_s2: 'activities',
  d3_s4: 'activities',
  d4_s3: 'activities',
  d5_s1: 'activities',
  d5_s2: 'activities',
  d5_s3: 'activities',
  d6_s2: 'activities',
  d6_s3: 'activities',
  d7_s1: 'activities',
  d6_s1: 'transit',
  d8_s1: 'transit'
};

export const FIXED_STAYS = [
  {
    id: 'stay_goa',
    title: 'North Goa 3N Boutique Stay (Assagao / Vagator)',
    scope: 'Nights 1–3 · Mar 6–9',
    est: 16500
  },
  {
    id: 'stay_agatti',
    title: 'Agatti Island 2N Full-Board Beachfront Stay',
    scope: 'Nights 4–5 · Mar 9–11',
    est: 13000
  },
  {
    id: 'stay_atoll',
    titleBangaram: 'Bangaram AC Cottage (2N Full Board)',
    titleThinnakara: 'Thinnakara Beach Tent (2N Full Board)',
    scope: 'Nights 6–7 · Mar 11–13',
    estBangaram: 36000,
    estThinnakara: 24000
  }
];

export const WALLET_FIELDS = [
  { key: 'pnr_del_gox', label: 'DEL → GOX PNR', placeholder: 'e.g., 6E / IX booking reference' },
  { key: 'pnr_gox_agx', label: 'GOX → AGX (FLY91) PNR', placeholder: 'e.g., FLY91 IC 1702 PNR' },
  { key: 'pnr_return', label: 'AGX → GOX & GOX → DEL PNRs', placeholder: 'e.g., IC 1703 PNR / 6E 2413 PNR' },
  { key: 'permit_number', label: 'Lakshadweep Entry Permit Number', placeholder: 'e.g., LKP-2027-XXXX (Agatti, Bangaram, Thinnakara)' },
  { key: 'goa_stay', label: 'North Goa Stay Name & Address', placeholder: 'Boutique stay in Assagao / Vagator' },
  { key: 'boat_coord', label: 'Agatti / Bangaram Speedboat Coordinator Phone', placeholder: '+91 9XXXX XXXXX (Coordinator name)', isPhone: true }
];

export const EMERGENCY_FIELDS = [
  { key: 'agatti_port', label: 'Agatti Port Control / Resort Emergency', placeholder: 'Save local port/resort landline or BSNL mobile', isPhone: true },
  { key: 'fly91_desk', label: 'FLY91 Agatti & Mopa Airport Desk', placeholder: 'Save FLY91 support / station phone', isPhone: true }
];

export const MASTER_CHECKLIST = [
  { id: 'mc_1', text: 'Book 2N Bangaram/Thinnakara via SPORTS' },
  { id: 'mc_2', text: 'Book 2N Agatti full-board + scuba slot' },
  { id: 'mc_3', text: 'Book 3N North Goa stay in Assagao/Vagator' },
  { id: 'mc_4', text: 'Book DEL → GOX → AGX → DEL flights' },
  { id: 'mc_5', text: 'Apply for Lakshadweep Entry Permit ≥14 days prior listing Agatti, Bangaram & Thinnakara' },
  { id: 'mc_6', text: 'Pack under ATR-72 15kg+7kg limit & casino smart-casuals' }
];

export const PACKING_CHECKLIST = [
  { id: 'pk_1', text: 'Original physical Aadhaar / Passport / DL (mandatory for Goa casino & Agatti airport)' },
  { id: 'pk_2', text: '2 printed copies of Lakshadweep Entry Permit (listing Agatti, Bangaram & Thinnakara)' },
  { id: 'pk_3', text: 'Weigh bags under ATR-72 limit: ≤15 kg check-in + ≤7 kg cabin per passenger' },
  { id: 'pk_4', text: 'Goa casino smart-casuals & closed shoes (no shorts or flip-flops after 19:00)' },
  { id: 'pk_5', text: 'Reef-safe sunscreen (SPF 50+), UV sunglasses & soothing aloe gel' },
  { id: 'pk_6', text: 'Waterproof phone pouch + 10L dry bag for speedboats & sandbank transfers' },
  { id: 'pk_7', text: 'Water shoes / strapped sandals for coral edges & lagoon boat landings' },
  { id: 'pk_8', text: '2 sets quick-dry swimwear, UV rash guard & compact microfiber towel' },
  { id: 'pk_9', text: 'Light windbreaker or shawl for breezy Goa scooter rides & morning boats' },
  { id: 'pk_10', text: 'Active BSNL / Airtel SIM, 20,000 mAh power bank & charging cables (cabin bag only)' },
  { id: 'pk_11', text: 'Motion-sickness tablets (for lagoon boats), ORS sachets & basic first-aid kit' },
  { id: 'pk_12', text: 'Physical ₹ cash withdrawn in Goa before Day 4 flight (scarce ATMs in Lakshadweep)' }
];

export const DAYS = [
  {
    day: 1,
    shortDate: 'Mar 6',
    fullDate: 'Sat, Mar 6, 2027',
    region: 'North Goa',
    title: 'Day 1 — Sat, Mar 6 · North Goa: Arrival, Cafes & Vagator Sunset',
    stops: [
      {
        id: 'd1_s1',
        slot: 'Morning',
        time: '08:30 – 12:30',
        title: 'Fly DEL → GOX + Prepaid Luggage Cab to Assagao/Vagator + Collect Scooter',
        desc: 'Morning non-stop flight from Delhi to Mopa (GOX), take a prepaid airport cab with luggage straight to your Assagao/Vagator stay to drop bags, then pick up a 3-day self-drive scooter.',
        highlights: ['Prepaid Mopa cab with luggage first', '3-day scooter pickup after bag drop'],
        maps: [{ label: 'Open in Maps', query: 'Assagao North Goa' }],
        est: 16150,
        estNote: 'Flights ₹13,500 + Mopa cab ₹1,300 + 3-day scooter ₹1,350',
        tags: ['logistics'],
        transitAfter: '~10 min scooter ride to Anjuna'
      },
      {
        id: 'd1_s2',
        slot: 'Afternoon',
        time: '13:00 – 16:30',
        title: 'Garden Brunch at Artjuna or Baba Au Rhum (Anjuna)',
        desc: 'Relaxed brunch under the trees before resting through peak afternoon heat.',
        highlights: ['Artjuna garden courtyard & cold brew', 'Shakshuka & smoothie bowls', 'Baba Au Rhum wood-fired sourdough & croissants'],
        maps: [
          { label: 'Maps: Artjuna', query: 'Artjuna Anjuna Goa' },
          { label: 'Maps: Baba Au Rhum', query: 'Baba Au Rhum Anjuna Goa' }
        ],
        est: 2200,
        tags: ['cafes'],
        transitAfter: '~10 min scooter ride to Vagator Beach'
      },
      {
        id: 'd1_s3',
        slot: 'Evening',
        time: '17:30 – 19:15',
        title: 'Pure Shoreline Sunset at Vagator Beach',
        desc: 'Golden-hour sunset directly on the sand (no cliff clubs).',
        highlights: ['Red laterite cliffs', 'Big Vagator / Ozran shoreline walk', 'Quiet sunset waves'],
        maps: [{ label: 'Open in Maps', query: 'Vagator Beach Goa' }],
        est: 0,
        tags: ['sunset'],
        transitAfter: '~12 min scooter ride to Assagao / Arpora'
      },
      {
        id: 'd1_s4',
        slot: 'Night',
        time: '20:00 – 00:30',
        title: 'Candlelight Dinner (Gunpowder / Sublime) & Drinks at Cajy Bar',
        desc: 'Goan-Portuguese dinner in Assagao followed by casual late-night drinks in Arpora.',
        highlights: ['Gunpowder prawn/pork curry & appams', 'Sublime European plates', 'Cajy Bar neighborhood cocktails'],
        maps: [
          { label: 'Maps: Gunpowder', query: 'Gunpowder Assagao Goa' },
          { label: 'Maps: Cajy Bar', query: 'Cajy Bar Arpora Goa' }
        ],
        est: 4500,
        tags: ['cafes', 'nightlife']
      }
    ],
    checklist: [
      { id: 'd1_c1', text: 'Book prepaid Mopa cab for luggage transfer' },
      { id: 'd1_c2', text: 'Inspect scooter brakes, lights & 2 helmets' },
      { id: 'd1_c3', text: 'Reach Vagator Beach by 17:30 for sunset' },
      { id: 'd1_c4', text: 'Confirm dinner table at Gunpowder or Sublime' }
    ]
  },
  {
    day: 2,
    shortDate: 'Mar 7',
    fullDate: 'Sun, Mar 7, 2027',
    region: 'North Goa',
    title: 'Day 2 — Sun, Mar 7 · North Goa: Babka, Padaria Prazeres, Caranzalem & Assagao Night',
    stops: [
      {
        id: 'd2_s1',
        slot: 'Morning',
        time: '09:30 – 12:00',
        title: 'Specialty Coffee & Desserts at Babka (Anjuna)',
        desc: 'Slow Sunday morning over craft bakes and pour-over coffee.',
        highlights: ['Signature chocolate babka', 'Pistachio cruffins', 'Iced pour-over coffee & cinnamon rolls'],
        maps: [{ label: 'Open in Maps', query: 'Babka Goa Anjuna' }],
        est: 1400,
        tags: ['cafes'],
        transitAfter: '~25–30 min coastal scooter ride north to Ashwem / Morjim'
      },
      {
        id: 'd2_s2',
        slot: 'Early Afternoon',
        time: '12:30 – 15:00',
        title: 'Beach Lounging at Ashwem / Morjim',
        desc: 'Uncrowded northern stretch for a calm swim and sunbeds.',
        highlights: ['Clean wide sands', 'Quiet beach beds', 'Sea breeze'],
        maps: [{ label: 'Open in Maps', query: 'Ashwem Beach Goa' }],
        est: 1500,
        tags: ['sunset'],
        transitAfter: '~45 min scooter ride south to Caranzalem (Panaji)'
      },
      {
        id: 'd2_s3',
        slot: 'Late Afternoon & Sunset',
        time: '15:30 – 18:45',
        title: 'Padaria Prazeres + Caranzalem Beach Sunset (Panaji)',
        desc: 'Visit Padaria Prazeres on Sunday (closed Mondays!) for European pastries and sandwiches, then walk next door (~2 min walk) to Caranzalem Beach for sunset.',
        highlights: ['Pastéis de Nata & Berliner doughnuts', 'Roast chicken / smoked salmon ciabatta', 'Flat whites', 'Caranzalem shoreline sunset stroll'],
        maps: [
          { label: 'Maps: Padaria Prazeres', query: 'Padaria Prazeres Caranzalem Goa' },
          { label: 'Maps: Caranzalem Beach', query: 'Caranzalem Beach Goa' }
        ],
        est: 1600,
        tags: ['cafes', 'sunset'],
        transitAfter: '~35 min scooter ride back north to Assagao'
      },
      {
        id: 'd2_s4',
        slot: 'Night',
        time: '20:30 – 01:00',
        title: "Night Out at Pablos & Darling's Lane (Assagao)",
        desc: 'Return north for courtyard cocktails, music, and intimate speakeasy vibes.',
        highlights: ['Pablos heritage courtyard cocktails & music', "Darling's Lane intimate bar & small plates"],
        maps: [
          { label: 'Maps: Pablos', query: 'Pablos Assagao Goa' },
          { label: "Maps: Darling's Lane", query: 'Darlings Lane Assagao Goa' }
        ],
        est: 3500,
        tags: ['nightlife']
      }
    ],
    checklist: [
      { id: 'd2_c1', text: 'Visit Padaria Prazeres before 18:00 (closed Mondays)' },
      { id: 'd2_c2', text: 'Walk across to Caranzalem Beach for 18:15 sunset' },
      { id: 'd2_c3', text: 'Carry light jacket for evening scooter ride back north' },
      { id: 'd2_c4', text: "Evening cocktails at Pablos & Darling's Lane" }
    ]
  },
  {
    day: 3,
    shortDate: 'Mar 8',
    fullDate: 'Mon, Mar 8, 2027',
    region: 'Panaji · North Goa',
    title: 'Day 3 — Mon, Mar 8 · Panaji: Caravela, Fontainhas Photos, Ritz Classic & Casino Night',
    stops: [
      {
        id: 'd3_s1',
        slot: 'Morning',
        time: '09:30 – 12:30',
        title: 'Caravela Café & Fontainhas Heritage Couple Photo Walk',
        desc: "Estate coffee and breakfast in Panjim's Latin Quarter, followed by clicking couple photos along the colourful Portuguese lanes.",
        highlights: ['Caravela single-estate espresso & chorizo pao', 'Pastel yellow & blue heritage houses', 'Azulejo tiles & staircases for couple portraits'],
        maps: [
          { label: 'Maps: Caravela Café', query: 'Caravela Cafe and Bistro Panaji Goa' },
          { label: 'Maps: Fontainhas', query: 'Fontainhas Panaji Goa' }
        ],
        est: 1400,
        tags: ['cafes'],
        transitAfter: '~5 min walk through central Panaji'
      },
      {
        id: 'd3_s2',
        slot: 'Afternoon',
        time: '13:00 – 15:30',
        title: 'Goan Fish Thali Lunch at Ritz Classic (Panaji)',
        desc: 'Iconic weekday thali lunch before heading back to your Assagao/Vagator stay to rest and dress up.',
        highlights: ['Kingfish (vison) thali', 'Prawns rava fry', 'Sol kadhi'],
        maps: [{ label: 'Open in Maps', query: 'Ritz Classic Panaji Goa' }],
        est: 1600,
        tags: ['cafes'],
        transitAfter: '~35 min back to stay to dress up · park scooter & take cab to Fontainhas'
      },
      {
        id: 'd3_s3',
        slot: 'Evening',
        time: '18:30 – 20:15',
        title: 'Pre-Casino Feni Cocktails at Joseph Bar & Antonio 31 + Panaji Cab',
        desc: 'Park the scooter at your stay and take a round-trip cab to Fontainhas for pre-casino drinks and tapas.',
        highlights: ['Joseph Bar cashew feni urrak & kokum highballs', 'Antonio 31 modern Goan petiscos & craft cocktails'],
        maps: [
          { label: 'Maps: Joseph Bar', query: 'Joseph Bar Fontainhas Goa' },
          { label: 'Maps: Antonio 31', query: 'Antonio 31 Fontainhas Goa' }
        ],
        est: 3200,
        estNote: 'Drinks ₹2,000 + Round-trip Panaji cab ₹1,200',
        tags: ['cafes', 'nightlife'],
        transitAfter: '~8 min cab or walk to Mandovi River Casino Jetty'
      },
      {
        id: 'd3_s4',
        slot: 'Night',
        time: '20:30 – 01:00',
        title: 'Monday Offshore Casino Night (Deltin Royale / Big Daddy)',
        desc: 'Weekday evening entry on the Mandovi River with lower crowds, unlimited buffet dinner, drinks, and One-Time Play Coupons.',
        highlights: ['₹1,500–₹2,000 One-Time Play Coupons', 'Unlimited buffet dinner & house drinks', 'Roulette, blackjack, baccarat & live acts'],
        maps: [
          { label: 'Maps: Deltin Royale Jetty', query: 'Deltin Royale Jetty Panaji Goa' },
          { label: 'Maps: Big Daddy Jetty', query: 'Big Daddy Casino Jetty Panaji Goa' }
        ],
        est: 8000,
        tags: ['nightlife']
      }
    ],
    checklist: [
      { id: 'd3_c1', text: 'Carry original physical Aadhaar / Passport / DL (no digital copies)' },
      { id: 'd3_c2', text: 'Wear smart-casuals & closed shoes (no shorts/flip-flops after 19:00)' },
      { id: 'd3_c3', text: 'Park scooter at stay & take round-trip cab to Panaji' },
      { id: 'd3_c4', text: 'Pack bags tonight under 15 kg check-in + 7 kg cabin for tomorrow' }
    ]
  },
  {
    day: 4,
    shortDate: 'Mar 9',
    fullDate: 'Tue, Mar 9, 2027',
    region: 'Goa → Agatti Island',
    title: 'Day 4 — Tue, Mar 9 · Goa → Agatti Island: Flight & Lagoon Sunset',
    stops: [
      {
        id: 'd4_s1',
        slot: 'Morning',
        time: '09:30 – 12:50',
        title: 'Return Scooter, Luggage Cab to Mopa & FLY91 IC 1702 (12:50 → 14:35)',
        desc: 'Hand back scooter keys at 10:30 AM, take a luggage cab to Mopa (GOX), and fly non-stop to Agatti (AGX).',
        highlights: ['Strict ATR-72 baggage cap (15 kg check-in + 7 kg cabin)', 'Aerial views of coral atolls on landing'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Airport Lakshadweep' }],
        est: 11800,
        estNote: 'GOX–AGX flights ₹10,500 + Mopa cab ₹1,300',
        tags: ['logistics'],
        transitAfter: '~10 min island transfer from Agatti airstrip to beachfront stay'
      },
      {
        id: 'd4_s2',
        slot: 'Afternoon',
        time: '14:35 – 17:30',
        title: 'Agatti Arrival, Lagoon Transfer & Welcome Lunch',
        desc: 'Short transfer to your beachfront Agatti property (all meals included in 2N Agatti package).',
        highlights: ['Fresh tender coconut welcome', 'Turquoise lagoon beachfront check-in'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Island Lakshadweep' }],
        est: 0,
        tags: ['cafes', 'scuba'],
        transitAfter: '~5 min barefoot shoreline walk to western beach'
      },
      {
        id: 'd4_s3',
        slot: 'Evening',
        time: '17:30 – 21:00',
        title: 'Sunset Walk at Agatti Western Beach & Eastern Jetty',
        desc: 'Unhurried dusk stroll and fresh grilled-seafood dinner by the water.',
        highlights: ['Lagoon sunset views', 'Agatti is a dry island (no alcohol)'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Island Eastern Jetty' }],
        est: 0,
        tags: ['sunset', 'scuba']
      }
    ],
    checklist: [
      { id: 'd4_c1', text: 'Return Goa scooter & helmets by 10:30 AM' },
      { id: 'd4_c2', text: 'Keep printed Lakshadweep Entry Permit & ID handy at GOX' },
      { id: 'd4_c3', text: 'Weigh bags under 15 kg check-in + 7 kg cabin' },
      { id: 'd4_c4', text: "Confirm tomorrow morning's scuba dive slot with resort" }
    ]
  },
  {
    day: 5,
    shortDate: 'Mar 10',
    fullDate: 'Wed, Mar 10, 2027',
    region: 'Agatti Island',
    title: 'Day 5 — Wed, Mar 10 · Agatti Island: Scuba Diving, Lagoon Safari & Stargazing',
    stops: [
      {
        id: 'd5_s1',
        slot: 'Morning',
        time: '08:30 – 12:30',
        title: "Discover Scuba Diving on Agatti's Coral Reef Wall (2 Adults)",
        desc: 'Guided beginner/certified reef dive in calm March visibility (20m+).',
        highlights: ['Green sea turtles & reef sharks', 'Hard & soft coral gardens', 'Underwater photos/video'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Island Lakshadweep' }],
        est: 7500,
        tags: ['scuba'],
        transitAfter: '~5 min walk to resort lagoon boat jetty after lunch'
      },
      {
        id: 'd5_s2',
        slot: 'Afternoon',
        time: '13:00 – 16:30',
        title: 'Glass-Bottom Boat Ride, Snorkeling & Lagoon Kayaking',
        desc: 'Explore shallow coral beds and seagrass turtle feeding zones after lunch.',
        highlights: ['Glass-bottom reef viewing', 'Clear-water lagoon kayaking'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Island Lakshadweep' }],
        est: 1500,
        tags: ['scuba'],
        transitAfter: '~2 min walk onto unlit western beach after dinner'
      },
      {
        id: 'd5_s3',
        slot: 'Night',
        time: '20:00 – 22:00',
        title: 'Dark-Sky Milky Way Stargazing on Agatti Beach',
        desc: 'Walk out onto the unlit western shoreline after dinner for unobstructed southern-sky stargazing.',
        highlights: ['Near-zero light pollution', 'Clear March night skies'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Island Lakshadweep' }],
        est: 0,
        tags: ['sunset', 'bioluminescence']
      }
    ],
    checklist: [
      { id: 'd5_c1', text: 'Apply reef-safe sunscreen 30 mins before diving' },
      { id: 'd5_c2', text: 'Use waterproof phone pouch for kayaking/boat' },
      { id: 'd5_c3', text: "Confirm tomorrow's 09:30 speedboat to Bangaram/Thinnakara" },
      { id: 'd5_c4', text: 'Pack small overnight daypack if leaving main suitcase on Agatti' }
    ]
  },
  {
    day: 6,
    shortDate: 'Mar 11',
    fullDate: 'Thu, Mar 11, 2027',
    region: 'Bangaram / Thinnakara',
    title: 'Day 6 — Thu, Mar 11 · Uninhabited Atoll: Bangaram / Thinnakara & Bioluminescence',
    stops: [
      {
        id: 'd6_s1',
        slot: 'Morning',
        time: '09:30 – 11:30',
        title: 'Speedboat Transfer Across Lagoon to Bangaram / Thinnakara',
        desc: '30–40 minute open speedboat ride across vivid turquoise channels to your uninhabited island stay.',
        highlights: ['Flying fish & dolphin sightings en route', 'Zero cars, roads, or day-trip crowds after 16:00'],
        maps: [
          { label: 'Maps: Bangaram', query: 'Bangaram Island Lakshadweep' },
          { label: 'Maps: Thinnakara', query: 'Thinnakara Island Lakshadweep' }
        ],
        est: 11000,
        estNote: 'Covers return speedboats + permits',
        tags: ['scuba'],
        transitAfter: '~2 min wade-in landing onto uninhabited white-sand shore'
      },
      {
        id: 'd6_s2',
        slot: 'Afternoon',
        time: '12:00 – 17:30',
        title: 'Atoll Check-In, Hammocks & Low-Tide Sandbank Walk',
        desc: 'Buffet lunch on the sand, afternoon rest, and walking the exposed white sandbar linking Bangaram and Thinnakara at low tide.',
        highlights: ['Walkable turquoise sandbank strip', 'Private beach hammocks'],
        maps: [{ label: 'Open in Maps', query: 'Thinnakara Island Lakshadweep' }],
        est: 0,
        tags: ['sunset', 'scuba'],
        transitAfter: '~2 min walk along the wet shoreline after dusk'
      },
      {
        id: 'd6_s3',
        slot: 'Night',
        time: '20:30 – 22:30',
        title: 'Dedicated Bioluminescence Shoreline Walk (New Moon Window)',
        desc: 'Barefoot walk along the wet tide line with all flashlights off to spot electric-blue glowing plankton in the surf and footprints.',
        highlights: ['March 8 New Moon dark-sky advantage', 'Glowing dinoflagellates in wet sand & gentle waves'],
        maps: [{ label: 'Open in Maps', query: 'Bangaram Island Lakshadweep' }],
        est: 0,
        tags: ['bioluminescence', 'sunset']
      }
    ],
    checklist: [
      { id: 'd6_c1', text: 'Wear water shoes/sandals for boarding speedboat' },
      { id: 'd6_c2', text: 'Check low-tide timing for the Bangaram–Thinnakara sandbank walk' },
      { id: 'd6_c3', text: 'Turn off all phone flashlights during bioluminescence walk' },
      { id: 'd6_c4', text: 'Keep BSNL/Airtel SIM on (expect near-zero data on atoll)' }
    ]
  },
  {
    day: 7,
    shortDate: 'Mar 12',
    fullDate: 'Fri, Mar 12, 2027',
    region: 'Private Atoll',
    title: 'Day 7 — Fri, Mar 12 · Private Atoll Day: House Reef & Candlelit Dinner',
    stops: [
      {
        id: 'd7_s1',
        slot: 'Morning',
        time: '08:30 – 12:00',
        title: 'House-Reef Snorkeling & Sea Kayaking Off the Beach',
        desc: 'Wade straight in from your cottage/tent to snorkel over shallow coral heads.',
        highlights: ['Stingrays & sea turtles metres from shore', 'Crystal-clear morning lagoon'],
        maps: [{ label: 'Open in Maps', query: 'Bangaram Island Lakshadweep' }],
        est: 0,
        tags: ['scuba'],
        transitAfter: '~1 min walk straight back to your beachfront cottage/tent'
      },
      {
        id: 'd7_s2',
        slot: 'Afternoon',
        time: '12:30 – 17:00',
        title: 'Slow Island Lunch & Unhurried Honeymoon Downtime',
        desc: 'Fresh coastal buffet lunch, afternoon shade, and shoreline photography.',
        highlights: ['Complete digital detox', '360-degree turquoise lagoon views'],
        maps: [{ label: 'Open in Maps', query: 'Bangaram Island Lakshadweep' }],
        est: 0,
        tags: ['sunset', 'cafes'],
        transitAfter: '~3 min shoreline walk to Bangaram beach bar for golden hour'
      },
      {
        id: 'd7_s3',
        slot: 'Evening',
        time: '17:30 – 21:30',
        title: 'Sunset Cocktails & Candlelit Beach Dinner',
        desc: "Sunset drinks at Bangaram's beach bar (the only licensed bar in Lakshadweep) followed by a private candlelit dinner on the sand.",
        highlights: ['Only licensed island bar in Lakshadweep', 'Candlelit beachfront dinner'],
        maps: [{ label: 'Open in Maps', query: 'Bangaram Island Lakshadweep' }],
        est: 2500,
        tags: ['sunset', 'cafes', 'nightlife']
      }
    ],
    checklist: [
      { id: 'd7_c1', text: 'Pack bags tonight before sleep for early morning boat' },
      { id: 'd7_c2', text: 'Set 07:30 alarm for breakfast & boat check-out' },
      { id: 'd7_c3', text: 'Settle any bar/activity extras before morning departure' }
    ]
  },
  {
    day: 8,
    shortDate: 'Mar 13',
    fullDate: 'Sat, Mar 13, 2027',
    region: 'Return Loop · AGX → GOX → DEL',
    title: 'Day 8 — Sat, Mar 13 · Return Loop: AGX → GOX → DEL',
    stops: [
      {
        id: 'd8_s1',
        slot: 'Morning',
        time: '08:30 – 12:30',
        title: 'Morning Speedboat Back to Agatti Airport (AGX)',
        desc: 'Early breakfast and 09:30 speedboat transfer back to Agatti Island for airport check-in.',
        highlights: ['Arrive at AGX by 12:30 for 14:55 flight'],
        maps: [{ label: 'Open in Maps', query: 'Agatti Airport Lakshadweep' }],
        est: 0,
        tags: ['scuba'],
        transitAfter: '~30–40 min speedboat + 10 min transfer to Agatti Airport terminal'
      },
      {
        id: 'd8_s2',
        slot: 'Afternoon',
        time: '14:55 – 17:05',
        title: 'Fly FLY91 IC 1703 Non-Stop AGX → GOX',
        desc: 'Afternoon regional hop back to North Goa Mopa Airport (GOX).',
        highlights: ['2h 10m direct flight'],
        maps: [{ label: 'Open in Maps', query: 'Manohar International Airport Goa' }],
        est: 12500,
        tags: ['logistics'],
        transitAfter: 'Collect bags at Mopa (GOX) · 4h 55m self-transfer dinner buffer'
      },
      {
        id: 'd8_s3',
        slot: 'Evening & Night',
        time: '17:05 – 00:25+1',
        title: 'Mopa Dinner Buffer (4h 55m) & IndiGo 6E 2413 GOX → DEL (22:00 → 00:25)',
        desc: 'Collect bags at Mopa, enjoy a relaxed terminal dinner during your safe 4h 55m self-transfer buffer, and fly non-stop back to Delhi—leaving all of Sunday, Mar 14 at home to rest.',
        highlights: ['Safe 4h 55m self-transfer buffer against island wind delays', 'Full Sunday Mar 14 recovery day at home'],
        maps: [{ label: 'Open in Maps', query: 'Indira Gandhi International Airport Delhi' }],
        est: 13000,
        estNote: 'GOX–DEL flights ₹11,500 + Mopa airport dinner ₹1,500',
        tags: ['cafes']
      }
    ],
    checklist: [
      { id: 'd8_c1', text: 'Board 09:30 return speedboat to Agatti' },
      { id: 'd8_c2', text: 'Re-check bags at Mopa (GOX) after 17:05 landing (separate PNRs)' },
      { id: 'd8_c3', text: 'Board IndiGo 6E 2413 at 22:00 for Delhi' }
    ]
  }
];

export const PHASE_CHECKLISTS = [
  {
    id: 'pre',
    label: 'Pre-Trip',
    subtitle: 'Bookings, permits & packing before takeoff',
    groups: [
      {
        id: 'pre_bookings',
        label: 'Bookings & Permits',
        items: [
          { id: 'mc_1', checkType: 'master', text: 'Book 2N Bangaram/Thinnakara via SPORTS' },
          { id: 'mc_2', checkType: 'master', text: 'Book 2N Agatti full-board + scuba slot' },
          { id: 'mc_3', checkType: 'master', text: 'Book 3N North Goa stay in Assagao/Vagator' },
          { id: 'mc_4', checkType: 'master', text: 'Book DEL → GOX → AGX → DEL flights' },
          { id: 'mc_5', checkType: 'master', text: 'Apply for Lakshadweep Entry Permit ≥14 days prior listing Agatti, Bangaram & Thinnakara' }
        ]
      },
      {
        id: 'pre_packing',
        label: 'Pack Before Leaving',
        items: [
          { id: 'pk_1', checkType: 'packing', text: 'Original physical Aadhaar / Passport / DL (mandatory for Goa casino & Agatti airport)' },
          { id: 'pk_2', checkType: 'packing', text: '2 printed copies of Lakshadweep Entry Permit (listing Agatti, Bangaram & Thinnakara)' },
          { id: 'pk_3', checkType: 'packing', text: 'Weigh bags under ATR-72 limit: ≤15 kg check-in + ≤7 kg cabin per passenger' },
          { id: 'pk_4', checkType: 'packing', text: 'Goa casino smart-casuals & closed shoes (no shorts or flip-flops after 19:00)' },
          { id: 'pk_5', checkType: 'packing', text: 'Reef-safe sunscreen (SPF 50+), UV sunglasses & soothing aloe gel' },
          { id: 'pk_6', checkType: 'packing', text: 'Waterproof phone pouch + 10L dry bag for speedboats & sandbank transfers' },
          { id: 'pk_7', checkType: 'packing', text: 'Water shoes / strapped sandals for coral edges & lagoon boat landings' },
          { id: 'pk_8', checkType: 'packing', text: '2 sets quick-dry swimwear, UV rash guard & compact microfiber towel' },
          { id: 'pk_9', checkType: 'packing', text: 'Light windbreaker or shawl for breezy Goa scooter rides & morning boats' },
          { id: 'pk_10', checkType: 'packing', text: 'Active BSNL / Airtel SIM, 20,000 mAh power bank & charging cables (cabin bag only)' },
          { id: 'pk_11', checkType: 'packing', text: 'Motion-sickness tablets (for lagoon boats), ORS sachets & basic first-aid kit' }
        ]
      }
    ]
  },
  {
    id: 'mid',
    label: 'Mid-Trip',
    subtitle: 'On-the-ground logistics & timing reminders',
    groups: [
      {
        id: 'mid_goa',
        label: 'Goa · Days 1–3',
        items: [
          { id: 'd1_c1', checkType: 'day-item', day: 1, text: 'Book prepaid Mopa cab for luggage transfer' },
          { id: 'd1_c2', checkType: 'day-item', day: 1, text: 'Inspect scooter brakes, lights & 2 helmets' },
          { id: 'd1_c3', checkType: 'day-item', day: 1, text: 'Reach Vagator Beach by 17:30 for sunset' },
          { id: 'd1_c4', checkType: 'day-item', day: 1, text: 'Confirm dinner table at Gunpowder or Sublime' },
          { id: 'd2_c1', checkType: 'day-item', day: 2, text: 'Visit Padaria Prazeres before 18:00 (closed Mondays)' },
          { id: 'd2_c2', checkType: 'day-item', day: 2, text: 'Walk across to Caranzalem Beach for 18:15 sunset' },
          { id: 'd3_c3', checkType: 'day-item', day: 3, text: 'Park scooter at stay & take round-trip cab to Panaji' },
          { id: 'pk_12', checkType: 'packing', text: 'Withdraw physical ₹ cash in Goa before Day 4 flight (scarce ATMs in Lakshadweep)' }
        ]
      },
      {
        id: 'mid_islands',
        label: 'Islands · Days 4–6',
        items: [
          { id: 'd4_c1', checkType: 'day-item', day: 4, text: 'Return Goa scooter & helmets by 10:30 AM' },
          { id: 'd4_c4', checkType: 'day-item', day: 4, text: "Confirm tomorrow morning's scuba dive slot with resort" },
          { id: 'd5_c3', checkType: 'day-item', day: 5, text: "Confirm tomorrow's 09:30 speedboat to Bangaram/Thinnakara" },
          { id: 'd5_c4', checkType: 'day-item', day: 5, text: 'Pack small overnight daypack if leaving main suitcase on Agatti' },
          { id: 'd6_c2', checkType: 'day-item', day: 6, text: 'Check low-tide timing for the Bangaram–Thinnakara sandbank walk' },
          { id: 'd6_c3', checkType: 'day-item', day: 6, text: 'Turn off all phone flashlights during bioluminescence walk' }
        ]
      }
    ]
  },
  {
    id: 'end',
    label: 'End of Trip',
    subtitle: 'Wrap-up, boat check-out & return flights (Days 7–8)',
    groups: [
      {
        id: 'end_return',
        label: 'Return · Days 7–8',
        items: [
          { id: 'd7_c1', checkType: 'day-item', day: 7, text: 'Pack bags tonight before sleep for early morning boat' },
          { id: 'd7_c2', checkType: 'day-item', day: 7, text: 'Set 07:30 alarm for breakfast & boat check-out' },
          { id: 'd7_c3', checkType: 'day-item', day: 7, text: 'Settle any bar/activity extras before morning departure' },
          { id: 'd8_c1', checkType: 'day-item', day: 8, text: 'Board 09:30 return speedboat to Agatti' },
          { id: 'd8_c2', checkType: 'day-item', day: 8, text: 'Re-check bags at Mopa (GOX) after 17:05 landing (separate PNRs)' },
          { id: 'd8_c3', checkType: 'day-item', day: 8, text: 'Board IndiGo 6E 2413 at 22:00 for Delhi' }
        ]
      }
    ]
  }
];

