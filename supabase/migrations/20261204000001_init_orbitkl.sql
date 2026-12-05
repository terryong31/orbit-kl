-- OrbitKL initial schema migration (local & cloud-ready PostgreSQL)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  default_corridors JSONB NOT NULL DEFAULT '{}'::jsonb,
  exit_gates JSONB NOT NULL,
  ring_geometries JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS public.dispersal_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES public.venues(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('lrt_mrt', 'monorail', 'shuttle_bus', 'public_bus', 'ondemand_van', 'ehailing', 'ktm_brt')),
  ring_zone TEXT NOT NULL CHECK (ring_zone IN ('inner', 'outer')),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  max_queue_capacity INT NOT NULL,
  base_clearance_per_min INT NOT NULL,
  traffic_sensitivity DOUBLE PRECISION NOT NULL,
  is_scalable BOOLEAN NOT NULL DEFAULT FALSE,
  corridor_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  walking_minutes_from_center INT NOT NULL DEFAULT 10,
  UNIQUE (venue_id, code)
);

CREATE TABLE IF NOT EXISTS public.simulation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES public.venues(id) ON DELETE CASCADE,
  event_intake JSONB NOT NULL,
  ml_parameters JSONB NOT NULL,
  baseline_metrics JSONB NOT NULL,
  optimized_metrics JSONB NOT NULL,
  framework_report JSONB NOT NULL,
  baseline_playback JSONB NOT NULL,
  optimized_playback JSONB NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  active_alert JSONB DEFAULT NULL,
  is_golden_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.attendee_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES public.simulation_runs(id) ON DELETE CASCADE,
  destination_corridor TEXT NOT NULL,
  needs_accessibility BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_node_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes on foreign keys and query filters
CREATE INDEX IF NOT EXISTS idx_venues_slug ON public.venues (slug);
CREATE INDEX IF NOT EXISTS idx_dispersal_nodes_venue_id ON public.dispersal_nodes (venue_id);
CREATE INDEX IF NOT EXISTS idx_simulation_runs_venue_id ON public.simulation_runs (venue_id);
CREATE INDEX IF NOT EXISTS idx_simulation_runs_published ON public.simulation_runs (is_published) WHERE is_published = TRUE;
CREATE INDEX IF NOT EXISTS idx_simulation_runs_golden ON public.simulation_runs (is_golden_demo) WHERE is_golden_demo = TRUE;
CREATE INDEX IF NOT EXISTS idx_attendee_assignments_run_id ON public.attendee_assignments (run_id);

-- Row-Level Security (RLS)
ALTER TABLE public.venues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispersal_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.simulation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendee_assignments ENABLE ROW LEVEL SECURITY;

-- Explicit grants for Supabase Data API roles
GRANT SELECT ON public.venues TO anon, authenticated;
GRANT SELECT ON public.dispersal_nodes TO anon, authenticated;
GRANT SELECT ON public.simulation_runs TO anon, authenticated;
GRANT ALL ON public.venues, public.dispersal_nodes, public.simulation_runs, public.attendee_assignments TO service_role;

-- Public read policies for static venue metadata and published/golden runs
DROP POLICY IF EXISTS "Public read venues" ON public.venues;
CREATE POLICY "Public read venues" ON public.venues
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Public read dispersal nodes" ON public.dispersal_nodes;
CREATE POLICY "Public read dispersal nodes" ON public.dispersal_nodes
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Public read published or golden simulation runs" ON public.simulation_runs;
CREATE POLICY "Public read published or golden simulation runs" ON public.simulation_runs
  FOR SELECT TO anon, authenticated
  USING (is_published = TRUE OR is_golden_demo = TRUE);
