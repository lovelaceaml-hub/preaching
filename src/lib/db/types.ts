export interface LocationRow {
  id: number;
  clusterId: number;
  name: string;
  chain: string;
  type: string;
  address: string;
  active: boolean;
  traffic: number; // 1 light … 4 very busy
}

export interface ClusterRow {
  id: number;
  region: string;
  name: string;
  crossStreets: string;
  notes: string;
  locations: LocationRow[];
}

export interface SignupRow {
  id: number;
  date: string; // YYYY-MM-DD
  slot: string; // "16:00"
  locationId: number | null; // null = available, awaiting assignment
  name: string;
  group: string;
}

export interface PublicSignupRow {
  slot: string;
  locationId: number | null;
}

export interface MySignupRow extends SignupRow {
  locationName: string | null;
  address: string | null;
  region: string | null;
  clusterName: string | null;
}

export interface NewSignup {
  date: string;
  slots: string[];
  locationId: number | null;
  name: string;
  group: string;
  ownerToken: string;
}

export interface PreachingDb {
  getDirectory(): Promise<{ clusters: ClusterRow[] }>;
  getSignupsByDate(date: string): Promise<SignupRow[]>;
  getSignupsByToken(token: string, fromDate: string): Promise<MySignupRow[]>;
  createSignups(input: NewSignup): Promise<{ created: number; duplicates: number }>;
  deleteSignup(id: number, opts: { ownerToken?: string; admin?: boolean }): Promise<boolean>;
  createAdminSession(input: { id: string; tokenHash: string; expiresAt: string }): Promise<void>;
  getAdminSession(tokenHash: string, now: string): Promise<{ id: string } | null>;
  revokeAdminSession(tokenHash: string, now: string): Promise<void>;
  addCluster(input: { region: string; name: string; crossStreets?: string; notes?: string }): Promise<number>;
  addLocation(input: { clusterId: number; name: string; chain: string; type: string; address: string; traffic?: number }): Promise<number>;
  addLocationWithCluster(input: {
    region: string;
    clusterName: string;
    crossStreets?: string;
    name: string;
    chain: string;
    type: string;
    address: string;
    traffic?: number;
  }): Promise<{ id: number; clusterId: number }>;
  setLocationActive(id: number, active: boolean): Promise<boolean>;
  setLocationTraffic(id: number, traffic: number): Promise<boolean>;
  assignSignup(id: number, locationId: number | null): Promise<boolean>;
}
