import { setOptions, importLibrary } from '@googlemaps/js-api-loader';

export interface RouteStopItem {
  id: string;
  day: number;
  dayDate: string;
  region: string;
  slot: string;
  time: string;
  title: string;
  desc: string;
  highlights: string[];
  mapQuery: string;
  est: number;
  actual: number | null;
  checked: boolean;
  note: string;
  isCustom: boolean;
}

interface ResolvedPlace {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  googleMapsURI: string;
  location: { lat: number; lng: number };
}

interface RouteSummary {
  distanceText: string;
  durationText: string;
  polylines: google.maps.Polyline[];
}

const CONFIGURED_MAP_ID = String(import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID').trim() || 'DEMO_MAP_ID';
const ATTRIBUTION_ID = String(import.meta.env.VITE_GOOGLE_MAPS_ATTRIBUTION_ID || '').trim();

// Tier 1 Demo Key quota detection at module root (idempotent; skipped for custom production map IDs)
if (typeof window !== 'undefined') {
  const w = window as unknown as Record<string, unknown>;
  if (!w.__honeymoonGmpAuthPatched) {
    w.__honeymoonGmpAuthPatched = true;
    const prevAuthFail = typeof w.gm_authFailure === 'function' ? (w.gm_authFailure as () => void) : null;
    w.gm_authFailure = () => {
      if (prevAuthFail) prevAuthFail();
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    };

    if (CONFIGURED_MAP_ID === 'DEMO_MAP_ID') {
      const origConsoleError = console.error;
      console.error = (...args: unknown[]) => {
        origConsoleError.apply(console, args);
        const msg = args.map((a) => String(a)).join(' ');
        if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      };
    }
  }
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const status = (err as { status?: unknown; code?: unknown })?.status ?? (err as { code?: unknown })?.code;
  return (
    status === 429 ||
    status === 'OVER_QUERY_LIMIT' ||
    status === 'RESOURCE_EXHAUSTED' ||
    /OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|OverQuotaMapError|QuotaExceeded|429/i.test(msg)
  );
}

// Broad regional viewports (not specific business/place coordinates)
const REGION_VIEWPORTS = {
  goa: { center: { lat: 15.56, lng: 73.78 }, zoom: 11, radius: 35000 },
  lakshadweep: { center: { lat: 10.89, lng: 72.24 }, zoom: 11, radius: 45000 },
  all: { center: { lat: 13.2, lng: 73.1 }, zoom: 6, radius: 50000 },
};

function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return '';
  const mins = Math.round(millis / 60000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export class HoneymoonRouteMap {
  private containerEl: HTMLElement;
  private onSelectStop: (stop: RouteStopItem, place: ResolvedPlace | null) => void;
  private onStatus: (msg: string, isOfflineFallback: boolean) => void;
  private onRouteMeta: (text: string) => void;

  private map: google.maps.Map | null = null;
  private mapsLoaded = false;
  private loaderConfigured = false;
  private markers: google.maps.marker.AdvancedMarkerElement[] = [];
  private activePolylines: google.maps.Polyline[] = [];
  private placeCache = new Map<string, ResolvedPlace | null>();
  private failedPlaceKeys = new Set<string>();
  private routeCache = new Map<string, { path: google.maps.LatLngLiteral[]; distanceText: string; durationText: string } | null>();
  private failedRouteKeys = new Set<string>();
  private selectedStopId = '';
  private renderToken = 0;

  constructor(
    containerEl: HTMLElement,
    onSelectStop: (stop: RouteStopItem, place: ResolvedPlace | null) => void,
    onStatus: (msg: string, isOfflineFallback: boolean) => void,
    onRouteMeta: (text: string) => void
  ) {
    this.containerEl = containerEl;
    this.onSelectStop = onSelectStop;
    this.onStatus = onStatus;
    this.onRouteMeta = onRouteMeta;
  }

  private getApiKey(): string {
    const k = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
    if (!k || k === 'MY_GOOGLE_MAPS_API_KEY') return '';
    return k;
  }

  private clearOverlays(): void {
    for (const marker of this.markers) {
      marker.map = null;
    }
    this.markers = [];
    for (const poly of this.activePolylines) {
      poly.setMap(null);
    }
    this.activePolylines = [];
  }

  private async ensureMapInitialized(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onStatus('Offline mode — showing your saved route stop directory below.', true);
      return false;
    }
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.onStatus('Route Stop Directory — tap any stop for details or open directly in Google Maps.', true);
      return false;
    }

    if (this.mapsLoaded && this.map) return true;

    try {
      if (!this.loaderConfigured) {
        setOptions({
          key: apiKey,
          v: 'weekly',
          language: 'en',
          region: 'IN',
        });
        this.loaderConfigured = true;
      }

      const { Map } = (await importLibrary('maps')) as google.maps.MapsLibrary;
      this.map = new Map(this.containerEl, {
        center: REGION_VIEWPORTS.goa.center,
        zoom: REGION_VIEWPORTS.goa.zoom,
        mapId: CONFIGURED_MAP_ID,
        mapTypeControl: true,
        streetViewControl: false,
        fullscreenControl: true,
        ...(ATTRIBUTION_ID ? { internalUsageAttributionIds: [ATTRIBUTION_ID] } : {}),
      } as google.maps.MapOptions & { internalUsageAttributionIds?: string[] });

      this.mapsLoaded = true;
      return true;
    } catch (err) {
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      this.onStatus('Could not load live Google Map right now — showing offline route directory.', true);
      return false;
    }
  }

  private async resolveStopPlace(
    stop: RouteStopItem,
    PlaceClass: typeof google.maps.places.Place
  ): Promise<ResolvedPlace | null> {
    const queryKey = `${stop.day <= 3 ? 'goa' : 'lak'}::${stop.mapQuery.trim().toLowerCase()}`;
    if (this.placeCache.has(queryKey)) {
      return this.placeCache.get(queryKey) ?? null;
    }
    if (this.failedPlaceKeys.has(queryKey)) {
      return null;
    }

    const bias = stop.day <= 3 ? REGION_VIEWPORTS.goa : REGION_VIEWPORTS.lakshadweep;
    try {
      const { places } = await PlaceClass.searchByText({
        textQuery: stop.mapQuery,
        fields: ['id', 'displayName', 'location', 'formattedAddress', 'googleMapsURI'],
        maxResultCount: 1,
        locationBias: { center: bias.center, radius: bias.radius },
      });

      const first = places?.[0];
      if (!first || !first.location) {
        this.placeCache.set(queryKey, null);
        return null;
      }

      const lat = typeof first.location.lat === 'function' ? first.location.lat() : Number(first.location.lat);
      const lng = typeof first.location.lng === 'function' ? first.location.lng() : Number(first.location.lng);

      const resolved: ResolvedPlace = {
        placeId: first.id || '',
        displayName: first.displayName || stop.title,
        formattedAddress: first.formattedAddress || stop.region,
        googleMapsURI: first.googleMapsURI || '',
        location: { lat, lng },
      };
      this.placeCache.set(queryKey, resolved);
      return resolved;
    } catch (err) {
      this.failedPlaceKeys.add(queryKey);
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      return null;
    }
  }

  public async renderScope(
    scope: string,
    stops: RouteStopItem[]
  ): Promise<void> {
    const token = ++this.renderToken;
    this.onRouteMeta('');

    const ready = await this.ensureMapInitialized();
    if (token !== this.renderToken) return;
    if (!ready || !this.map) return;

    this.onStatus('Loading stop pins from Google Maps…', false);
    this.clearOverlays();

    try {
      const [{ AdvancedMarkerElement, PinElement }, { Place }, { LatLngBounds }] = await Promise.all([
        importLibrary('marker') as Promise<google.maps.MarkerLibrary>,
        importLibrary('places') as Promise<google.maps.PlacesLibrary>,
        importLibrary('core') as Promise<google.maps.CoreLibrary>,
      ]);
      if (token !== this.renderToken) return;

      // Resolve stops in small parallel batches to stay responsive & gentle on rate limits
      const resolvedPairs: Array<{ stop: RouteStopItem; place: ResolvedPlace }> = [];
      const batchSize = 4;
      for (let i = 0; i < stops.length; i += batchSize) {
        const slice = stops.slice(i, i + batchSize);
        const results = await Promise.all(slice.map((s) => this.resolveStopPlace(s, Place)));
        if (token !== this.renderToken) return;
        for (let j = 0; j < slice.length; j++) {
          const p = results[j];
          if (p) resolvedPairs.push({ stop: slice[j], place: p });
        }
      }

      if (resolvedPairs.length === 0) {
        const vp = scope === 'lakshadweep' || Number(scope) >= 4
          ? REGION_VIEWPORTS.lakshadweep
          : scope === 'all'
            ? REGION_VIEWPORTS.all
            : REGION_VIEWPORTS.goa;
        this.map.setCenter(vp.center);
        this.map.setZoom(vp.zoom);
        this.onStatus('Showing region overview. Tap any stop below to launch Google Maps directions.', false);
        return;
      }

      const bounds = new LatLngBounds();
      resolvedPairs.forEach(({ stop, place }, index) => {
        const isSelected = stop.id === this.selectedStopId;
        const pin = new PinElement({
          glyphText: stop.checked ? '✓' : String(index + 1),
          background: isSelected ? '#d97706' : stop.checked ? '#059669' : stop.day <= 3 ? '#0d9488' : '#0284c7',
          borderColor: '#ffffff',
          glyphColor: '#ffffff',
          scale: isSelected ? 1.15 : 1.0,
        });

        const marker = new AdvancedMarkerElement({
          map: this.map,
          position: place.location,
          title: `Day ${stop.day}: ${stop.title}`,
        });
        marker.append(pin);

        marker.addListener('click', () => {
          this.selectedStopId = stop.id;
          this.onSelectStop(stop, place);
        });

        this.markers.push(marker);
        bounds.extend(place.location);
      });

      this.map.fitBounds(bounds, 56);
      if (resolvedPairs.length === 1) {
        this.map.setZoom(14);
      }

      // Draw driving route on single North Goa day (Days 1-3), or dashed lagoon arcs on Lakshadweep
      const numericDay = Number(scope);
      const isSingleGoaDay = numericDay >= 1 && numericDay <= 3 && resolvedPairs.length >= 2;
      const isIslandScope =
        scope === 'lakshadweep' || (numericDay >= 4 && numericDay <= 8);

      if (isSingleGoaDay) {
        await this.drawGoaDrivingRoute(numericDay, resolvedPairs, token);
      } else if (isIslandScope && resolvedPairs.length >= 2) {
        this.drawIslandLagoonArcs(resolvedPairs);
        this.onRouteMeta(`Lagoon & island transfer path across ${resolvedPairs.length} stops`);
      } else if (scope === 'goa' && resolvedPairs.length >= 2) {
        this.onRouteMeta(`North Goa · ${resolvedPairs.length} mapped stops (pick Day 1, 2, or 3 for road route)`);
      } else {
        this.onRouteMeta(`${resolvedPairs.length} mapped stops across Goa & Lakshadweep`);
      }

      this.onStatus('', false);
    } catch (err) {
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      this.onStatus('Map partially loaded — tap any stop below to navigate in Google Maps.', false);
    }
  }

  private async drawGoaDrivingRoute(
    dayNum: number,
    pairs: Array<{ stop: RouteStopItem; place: ResolvedPlace }>,
    token: number
  ): Promise<void> {
    if (!this.map || pairs.length < 2) return;
    const routeKey = `day${dayNum}:${pairs.map((p) => p.place.placeId || `${p.place.location.lat},${p.place.location.lng}`).join('|')}`;

    if (this.failedRouteKeys.has(routeKey)) {
      this.drawFallbackPath(pairs);
      return;
    }

    const cached = this.routeCache.get(routeKey);
    if (cached) {
      const poly = new google.maps.Polyline({
        path: cached.path,
        geodesic: true,
        strokeColor: '#0d9488',
        strokeOpacity: 0.9,
        strokeWeight: 4,
        map: this.map,
      });
      this.activePolylines.push(poly);
      if (cached.distanceText || cached.durationText) {
        this.onRouteMeta(`Day ${dayNum} drive route · ${[cached.distanceText, cached.durationText].filter(Boolean).join(' · ')}`);
      }
      return;
    }

    try {
      const { Route } = (await importLibrary('routes')) as google.maps.RoutesLibrary;
      if (token !== this.renderToken) return;

      const origin = pairs[0].place.location;
      const destination = pairs[pairs.length - 1].place.location;
      const intermediates = pairs.slice(1, -1).map((p) => ({ location: p.place.location }));

      const { routes } = await Route.computeRoutes({
        origin,
        destination,
        intermediates: intermediates.length > 0 ? intermediates : undefined,
        travelMode: 'DRIVING',
        fields: ['path', 'distanceMeters', 'durationMillis'],
      } as google.maps.routes.ComputeRoutesRequest);

      if (token !== this.renderToken) return;
      const primary = routes?.[0];
      if (!primary) {
        this.routeCache.set(routeKey, null);
        this.drawFallbackPath(pairs);
        return;
      }

      const polylines = primary.createPolylines();
      for (const poly of polylines) {
        poly.setOptions({ strokeColor: '#0d9488', strokeWeight: 4, strokeOpacity: 0.9 });
        poly.setMap(this.map);
        this.activePolylines.push(poly);
      }

      const distanceText = formatDistance(Number((primary as unknown as { distanceMeters?: number }).distanceMeters || 0));
      const durationText = formatDuration(Number((primary as unknown as { durationMillis?: number }).durationMillis || 0));
      const rawPath = (primary.path || []).map((pt: google.maps.LatLng | google.maps.LatLngLiteral) => ({
        lat: typeof pt.lat === 'function' ? pt.lat() : Number(pt.lat),
        lng: typeof pt.lng === 'function' ? pt.lng() : Number(pt.lng),
      }));

      if (rawPath.length > 0) {
        this.routeCache.set(routeKey, { path: rawPath, distanceText, durationText });
      }
      if (distanceText || durationText) {
        this.onRouteMeta(`Day ${dayNum} drive route · ${[distanceText, durationText].filter(Boolean).join(' · ')}`);
      }
    } catch (err) {
      this.failedRouteKeys.add(routeKey);
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      this.drawFallbackPath(pairs);
    }
  }

  private drawIslandLagoonArcs(pairs: Array<{ stop: RouteStopItem; place: ResolvedPlace }>): void {
    if (!this.map) return;
    const poly = new google.maps.Polyline({
      path: pairs.map((p) => p.place.location),
      geodesic: true,
      strokeOpacity: 0,
      icons: [
        {
          icon: {
            path: 'M 0,-1 0,1',
            strokeOpacity: 0.85,
            strokeColor: '#0284c7',
            scale: 3,
          },
          offset: '0',
          repeat: '14px',
        },
      ],
      map: this.map,
    });
    this.activePolylines.push(poly);
  }

  private drawFallbackPath(pairs: Array<{ stop: RouteStopItem; place: ResolvedPlace }>): void {
    if (!this.map) return;
    const poly = new google.maps.Polyline({
      path: pairs.map((p) => p.place.location),
      geodesic: true,
      strokeColor: '#0d9488',
      strokeOpacity: 0.65,
      strokeWeight: 3,
      map: this.map,
    });
    this.activePolylines.push(poly);
  }

  public focusStop(stop: RouteStopItem): void {
    const queryKey = `${stop.day <= 3 ? 'goa' : 'lak'}::${stop.mapQuery.trim().toLowerCase()}`;
    const place = this.placeCache.get(queryKey) ?? null;
    this.selectedStopId = stop.id;
    if (this.map && place) {
      this.map.panTo(place.location);
      if ((this.map.getZoom() || 10) < 13) this.map.setZoom(13);
    }
    this.onSelectStop(stop, place);
  }
}
