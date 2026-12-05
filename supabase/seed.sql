-- OrbitKL seed data for KLCC Park & Bukit Jalil National Stadium

INSERT INTO public.venues (id, slug, name, center_lat, center_lng, default_corridors, exit_gates, ring_geometries)
VALUES (
  '11111111-1111-4111-8111-111111111111',
  'klcc-park',
  'KLCC Park & Esplanade',
  3.1557,
  101.7147,
  '{"pj_subang_kj": 0.4, "kepong_putrajaya_py": 0.3, "kl_sentral_hub": 0.2, "ehailing_local": 0.1}'::jsonb,
  '[{"id": "gate_a_suria", "name": "Gate A \u2014 Suria North / Ampang", "lat": 3.1576, "lng": 101.7124, "capacity_per_min": 450}, {"id": "gate_b_park_east", "name": "Gate B \u2014 Park East / Persiaran KLCC", "lat": 3.1552, "lng": 101.7176, "capacity_per_min": 420}, {"id": "gate_c_convention", "name": "Gate C \u2014 Convention / Conlay Link", "lat": 3.1528, "lng": 101.7141, "capacity_per_min": 400}, {"id": "gate_d_tun_razak", "name": "Gate D \u2014 Binjai / Tun Razak", "lat": 3.1568, "lng": 101.7192, "capacity_per_min": 380}]'::jsonb,
  '{"inner_ring": {"type": "Feature", "properties": {"radius_m": 800}, "geometry": {"type": "Polygon", "coordinates": [[[101.721897, 3.1557], [101.721836, 3.156644], [101.721652, 3.157573], [101.72135, 3.158469], [101.720933, 3.159317], [101.72041, 3.160104], [101.719789, 3.160816], [101.719082, 3.16144], [101.718299, 3.161966], [101.717454, 3.162384], [101.716563, 3.162688], [101.715639, 3.162873], [101.7147, 3.162935], [101.713761, 3.162873], [101.712837, 3.162688], [101.711946, 3.162384], [101.711101, 3.161966], [101.710318, 3.16144], [101.709611, 3.160816], [101.70899, 3.160104], [101.708467, 3.159317], [101.70805, 3.158469], [101.707748, 3.157573], [101.707564, 3.156644], [101.707503, 3.1557], [101.707564, 3.154756], [101.707748, 3.153827], [101.70805, 3.152931], [101.708467, 3.152083], [101.70899, 3.151296], [101.709611, 3.150584], [101.710318, 3.14996], [101.711101, 3.149434], [101.711946, 3.149016], [101.712837, 3.148712], [101.713761, 3.148527], [101.7147, 3.148465], [101.715639, 3.148527], [101.716563, 3.148712], [101.717454, 3.149016], [101.718299, 3.149434], [101.719082, 3.14996], [101.719789, 3.150584], [101.72041, 3.151296], [101.720933, 3.152083], [101.72135, 3.152931], [101.721652, 3.153827], [101.721836, 3.154756], [101.721897, 3.1557]]]}}, "outer_ring": {"type": "Feature", "properties": {"radius_m": 1500}, "geometry": {"type": "Polygon", "coordinates": [[[101.728195, 3.1557], [101.72808, 3.157471], [101.727735, 3.159211], [101.727168, 3.160891], [101.726387, 3.162483], [101.725406, 3.163958], [101.724242, 3.165292], [101.722915, 3.166462], [101.721448, 3.167448], [101.719864, 3.168233], [101.718193, 3.168803], [101.716461, 3.16915], [101.7147, 3.169266], [101.712939, 3.16915], [101.711207, 3.168803], [101.709536, 3.168233], [101.707952, 3.167448], [101.706485, 3.166462], [101.705158, 3.165292], [101.703994, 3.163958], [101.703013, 3.162483], [101.702232, 3.160891], [101.701665, 3.159211], [101.70132, 3.157471], [101.701205, 3.1557], [101.70132, 3.153929], [101.701665, 3.152189], [101.702232, 3.150509], [101.703013, 3.148917], [101.703994, 3.147442], [101.705158, 3.146108], [101.706485, 3.144938], [101.707952, 3.143952], [101.709536, 3.143167], [101.711207, 3.142597], [101.712939, 3.14225], [101.7147, 3.142134], [101.716461, 3.14225], [101.718193, 3.142597], [101.719864, 3.143167], [101.721448, 3.143952], [101.722915, 3.144938], [101.724242, 3.146108], [101.725406, 3.147442], [101.726387, 3.148917], [101.727168, 3.150509], [101.727735, 3.152189], [101.72808, 3.153929], [101.728195, 3.1557]]]}}}'::jsonb
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  center_lat = EXCLUDED.center_lat,
  center_lng = EXCLUDED.center_lng,
  default_corridors = EXCLUDED.default_corridors,
  exit_gates = EXCLUDED.exit_gates,
  ring_geometries = EXCLUDED.ring_geometries;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'KJ10', 'KLCC LRT', 'lrt_mrt', 'inner',
  3.1591, 101.7131, 1800, 280, 0.0, FALSE,
  '["pj_subang_kj", "kl_sentral_hub"]'::jsonb, 5
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'KJ09', 'Ampang Park LRT/MRT', 'lrt_mrt', 'inner',
  3.1602, 101.7194, 2400, 420, 0.0, FALSE,
  '["pj_subang_kj", "kepong_putrajaya_py", "kl_sentral_hub"]'::jsonb, 11
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'PY21', 'Persiaran KLCC MRT', 'lrt_mrt', 'inner',
  3.1556, 101.7204, 2200, 360, 0.0, FALSE,
  '["kepong_putrajaya_py"]'::jsonb, 9
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'PY22', 'Conlay MRT', 'lrt_mrt', 'inner',
  3.1511, 101.7173, 2200, 360, 0.0, FALSE,
  '["kepong_putrajaya_py", "pj_subang_kj"]'::jsonb, 14
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'MR07', 'Raja Chulan Monorail', 'monorail', 'inner',
  3.1508, 101.7103, 650, 110, 0.0, FALSE,
  '["kl_sentral_hub"]'::jsonb, 13
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'SHUTTLE_B', 'Outer Ring Shuttle Bay B (Jln Tun Razak)', 'shuttle_bus', 'outer',
  3.1626, 101.7228, 1200, 150, 0.65, TRUE,
  '["kl_sentral_hub", "pj_subang_kj", "kepong_putrajaya_py"]'::jsonb, 16
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'VAN_C', 'Outer Ring On-Demand Van Zone (OKU/Family)', 'ondemand_van', 'outer',
  3.1494, 101.7212, 300, 45, 0.75, TRUE,
  '["ehailing_local", "kl_sentral_hub", "pj_subang_kj", "kepong_putrajaya_py"]'::jsonb, 10
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '11111111-1111-4111-8111-111111111111', 'GRAB_D', 'Satellite Grab Pickup Zone (1.2km Perimeter)', 'ehailing', 'outer',
  3.1642, 101.7095, 500, 60, 0.9, FALSE,
  '["ehailing_local"]'::jsonb, 17
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.venues (id, slug, name, center_lat, center_lng, default_corridors, exit_gates, ring_geometries)
VALUES (
  '22222222-2222-4222-8222-222222222222',
  'bukit-jalil',
  'Stadium Nasional Bukit Jalil',
  3.0546,
  101.6914,
  '{"kl_sentral_hub": 0.35, "pj_subang_kj": 0.25, "putrajaya_south_ktm": 0.25, "ehailing_local": 0.15}'::jsonb,
  '[{"id": "gate_n_lrt", "name": "Gate North \u2014 Bukit Jalil LRT Plaza", "lat": 3.0574, "lng": 101.6916, "capacity_per_min": 550}, {"id": "gate_e_axiata", "name": "Gate East \u2014 Axiata Concourse", "lat": 3.0545, "lng": 101.6946, "capacity_per_min": 480}, {"id": "gate_s_kesas", "name": "Gate South \u2014 KESAS / TPM Boulevard", "lat": 3.0518, "lng": 101.6914, "capacity_per_min": 500}, {"id": "gate_w_park", "name": "Gate West \u2014 Sri Petaling Walk", "lat": 3.0547, "lng": 101.6881, "capacity_per_min": 450}]'::jsonb,
  '{"inner_ring": {"type": "Feature", "properties": {"radius_m": 800}, "geometry": {"type": "Polygon", "coordinates": [[[101.698597, 3.0546], [101.698535, 3.055544], [101.698351, 3.056473], [101.698049, 3.057369], [101.697633, 3.058217], [101.69711, 3.059004], [101.696489, 3.059716], [101.695781, 3.06034], [101.694998, 3.060866], [101.694154, 3.061284], [101.693263, 3.061588], [101.692339, 3.061773], [101.6914, 3.061835], [101.690461, 3.061773], [101.689537, 3.061588], [101.688646, 3.061284], [101.687802, 3.060866], [101.687019, 3.06034], [101.686311, 3.059716], [101.68569, 3.059004], [101.685167, 3.058217], [101.684751, 3.057369], [101.684449, 3.056473], [101.684265, 3.055544], [101.684203, 3.0546], [101.684265, 3.053656], [101.684449, 3.052727], [101.684751, 3.051831], [101.685167, 3.050983], [101.68569, 3.050196], [101.686311, 3.049484], [101.687019, 3.04886], [101.687802, 3.048334], [101.688646, 3.047916], [101.689537, 3.047612], [101.690461, 3.047427], [101.6914, 3.047365], [101.692339, 3.047427], [101.693263, 3.047612], [101.694154, 3.047916], [101.694998, 3.048334], [101.695781, 3.04886], [101.696489, 3.049484], [101.69711, 3.050196], [101.697633, 3.050983], [101.698049, 3.051831], [101.698351, 3.052727], [101.698535, 3.053656], [101.698597, 3.0546]]]}}, "outer_ring": {"type": "Feature", "properties": {"radius_m": 1500}, "geometry": {"type": "Polygon", "coordinates": [[[101.704894, 3.0546], [101.704778, 3.056371], [101.704434, 3.058111], [101.703867, 3.059791], [101.703086, 3.061383], [101.702105, 3.062858], [101.700942, 3.064192], [101.699615, 3.065362], [101.698147, 3.066348], [101.696564, 3.067133], [101.694892, 3.067703], [101.693161, 3.06805], [101.6914, 3.068166], [101.689639, 3.06805], [101.687908, 3.067703], [101.686236, 3.067133], [101.684653, 3.066348], [101.683185, 3.065362], [101.681858, 3.064192], [101.680695, 3.062858], [101.679714, 3.061383], [101.678933, 3.059791], [101.678366, 3.058111], [101.678022, 3.056371], [101.677906, 3.0546], [101.678022, 3.052829], [101.678366, 3.051089], [101.678933, 3.049409], [101.679714, 3.047817], [101.680695, 3.046342], [101.681858, 3.045008], [101.683185, 3.043838], [101.684653, 3.042852], [101.686236, 3.042067], [101.687908, 3.041497], [101.689639, 3.04115], [101.6914, 3.041034], [101.693161, 3.04115], [101.694892, 3.041497], [101.696564, 3.042067], [101.698147, 3.042852], [101.699615, 3.043838], [101.700942, 3.045008], [101.702105, 3.046342], [101.703086, 3.047817], [101.703867, 3.049409], [101.704434, 3.051089], [101.704778, 3.052829], [101.704894, 3.0546]]]}}}'::jsonb
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  center_lat = EXCLUDED.center_lat,
  center_lng = EXCLUDED.center_lng,
  default_corridors = EXCLUDED.default_corridors,
  exit_gates = EXCLUDED.exit_gates,
  ring_geometries = EXCLUDED.ring_geometries;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'SP31', 'Bukit Jalil LRT', 'lrt_mrt', 'inner',
  3.0585, 101.6917, 2400, 360, 0.0, FALSE,
  '["kl_sentral_hub", "city_north_sp", "pj_subang_kj"]'::jsonb, 4
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'SP30', 'Sri Petaling LRT', 'lrt_mrt', 'inner',
  3.0617, 101.6869, 2000, 310, 0.0, FALSE,
  '["kl_sentral_hub", "city_north_sp"]'::jsonb, 14
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'SP29', 'Awan Besar LRT', 'lrt_mrt', 'outer',
  3.0619, 101.6788, 1900, 290, 0.0, FALSE,
  '["pj_subang_kj", "kl_sentral_hub"]'::jsonb, 18
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'KB04_SHUTTLE', 'KTM Serdang / TBS Express Link', 'ktm_brt', 'outer',
  3.0472, 101.701, 1500, 220, 0.15, TRUE,
  '["putrajaya_south_ktm", "kl_sentral_hub"]'::jsonb, 16
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'BJ_SHUTTLE_A', 'PDRM Hub Shuttle Bay A (Jln Barat)', 'shuttle_bus', 'outer',
  3.0462, 101.6895, 1400, 180, 0.55, TRUE,
  '["kl_sentral_hub", "pj_subang_kj", "putrajaya_south_ktm"]'::jsonb, 13
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'BJ_BUS_PUBLIC', 'RapidKL Feeder Hub (Endah Parade)', 'public_bus', 'outer',
  3.0628, 101.6948, 750, 95, 0.75, FALSE,
  '["putrajaya_south_ktm", "kl_sentral_hub"]'::jsonb, 15
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'BJ_VAN_OKU', 'Outer Ring On-Demand Van Zone (OKU/Family)', 'ondemand_van', 'outer',
  3.0505, 101.686, 350, 55, 0.7, TRUE,
  '["ehailing_local", "kl_sentral_hub", "pj_subang_kj", "putrajaya_south_ktm"]'::jsonb, 8
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;

INSERT INTO public.dispersal_nodes (
  venue_id, code, name, mode, ring_zone, lat, lng, max_queue_capacity, base_clearance_per_min, traffic_sensitivity, is_scalable, corridor_tags, walking_minutes_from_center
) VALUES (
  '22222222-2222-4222-8222-222222222222', 'BJ_GRAB_TPM', 'Satellite Grab Zone (TPM Perimeter 1.2km)', 'ehailing', 'outer',
  3.0445, 101.6952, 600, 70, 0.88, FALSE,
  '["ehailing_local"]'::jsonb, 17
)
ON CONFLICT (venue_id, code) DO UPDATE SET
  name = EXCLUDED.name, mode = EXCLUDED.mode, ring_zone = EXCLUDED.ring_zone,
  lat = EXCLUDED.lat, lng = EXCLUDED.lng, max_queue_capacity = EXCLUDED.max_queue_capacity,
  base_clearance_per_min = EXCLUDED.base_clearance_per_min, traffic_sensitivity = EXCLUDED.traffic_sensitivity,
  is_scalable = EXCLUDED.is_scalable, corridor_tags = EXCLUDED.corridor_tags,
  walking_minutes_from_center = EXCLUDED.walking_minutes_from_center;
