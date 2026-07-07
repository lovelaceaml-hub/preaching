export interface LocationRow {
  id: number;
  clusterId: number;
  name: string;
  chain: string;
  type: string;
  address: string;
  active: boolean;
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
  locationId: number;
  name: string;
  group: string;
}

export interface MySignupRow extends SignupRow {
  locationName: string;
  address: string;
  region: string;
  clusterName: string;
}

export interface NewSignup {
  date: string;
  slots: string[];
  locationId: number;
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
  addCluster(input: { region: string; name: string; crossStreets?: string; notes?: string }): Promise<number>;
  addLocation(input: { clusterId: number; name: string; chain: string; type: string; address: string }): Promise<number>;
  setLocationActive(id: number, active: boolean): Promise<boolean>;
}
