export interface PriceRow {
  height: number;
  prices: number[];
}

export interface Product {
  id: number;
  name: string;
  room: string;
  mult: number;
  clearance: boolean;
  clearanceDiscountPct?: number;
}

export interface SiteSnapshot {
  banner: string;
  heroTitle: string;
  heroSubtitle: string;
  aboutText: string;
  address: string;
  hours: string;
  phone: string;
  matrix: PriceRow[];
  products: Product[];
}

export interface PublishedVersion {
  ver: number;
  at: string;
  note: string;
  snap: SiteSnapshot;
}

export interface SiteState {
  revision: number;
  versionCounter: number;
  published: SiteSnapshot;
  draft: SiteSnapshot;
  versions: PublishedVersion[];
  audit: string[];
  csrfToken: string | null;
  viewMode?: "published" | "draft";
}
