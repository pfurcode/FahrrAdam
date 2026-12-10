import type { RoutingPrefs, TravelMode } from '../types';

export const DEFAULT_PREFS: RoutingPrefs = {
  travelMode: 'bike',
  cobblestoneAversion: 85,
  trafficLightAversion: 70,
  avoidPavingStones: true,
  preferQuietStreets: true,
  allowSteps: false,
};

function sanitizePercent(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(100, value));
}

function sanitizeTravelMode(mode?: TravelMode): TravelMode {
  return mode === 'walk' ? 'walk' : 'bike';
}

/**
 * Returns a sanitized copy of RoutingPrefs with finite, clamped [0, 100] sliders
 * and a normalized travelMode ('bike' | 'walk').
 */
export function sanitizePrefs(prefs: RoutingPrefs): RoutingPrefs & { travelMode: TravelMode } {
  return {
    travelMode: sanitizeTravelMode(prefs.travelMode),
    cobblestoneAversion: sanitizePercent(
      prefs.cobblestoneAversion,
      DEFAULT_PREFS.cobblestoneAversion,
    ),
    trafficLightAversion: sanitizePercent(
      prefs.trafficLightAversion,
      DEFAULT_PREFS.trafficLightAversion,
    ),
    avoidPavingStones: Boolean(prefs.avoidPavingStones),
    preferQuietStreets: Boolean(prefs.preferQuietStreets),
    allowSteps: Boolean(prefs.allowSteps),
  };
}

/**
 * Converts UI preference sliders into concrete BRouter cost parameters.
 * All tag names & values are verified against BRouter's live lookups.dat.
 */
export function computeProfileWeights(prefs: RoutingPrefs) {
  const safe = sanitizePrefs(prefs);
  const cobbleRatio = safe.cobblestoneAversion / 100;
  const signalRatio = safe.trafficLightAversion / 100;

  // Quadratic curve gives fine control at lower settings and strong avoidance near 100%
  const cobblePenalty = Number((cobbleRatio * cobbleRatio * 22 + cobbleRatio * 3).toFixed(2));
  const settPenalty = Number((cobbleRatio * cobbleRatio * 18 + cobbleRatio * 2.5).toFixed(2));
  const unpavedPenalty = Number((cobbleRatio * cobbleRatio * 14 + cobbleRatio * 2.5).toFixed(2));
  const badSmoothnessPenalty = Number((cobbleRatio * cobbleRatio * 10 + cobbleRatio * 2).toFixed(2));
  const intermediateSmoothnessPenalty = Number((cobbleRatio * 1.1).toFixed(2));

  // Paving stones (Gehwegplatten / interlocking blocks): scales cleanly with cobbleRatio
  // and is strictly bounded <= cobblePenalty (and 0 at cobbleRatio === 0) to prevent inversions.
  const rawPaverPenalty = safe.avoidPavingStones
    ? cobbleRatio * cobbleRatio * 3.2 + cobbleRatio * 1.0
    : cobbleRatio * 0.15;
  const pavingStonesPenalty = Number(Math.min(cobblePenalty, rawPaverPenalty).toFixed(2));

  // Mild preference for confirmed smooth asphalt/concrete scaled with cobbleRatio (0..0.08)
  const confirmedSmoothBonus = Number((cobbleRatio * 0.08).toFixed(4));

  // Virtual meters added to path cost per traffic signal node
  // 0% -> 0m, 50% -> ~185m, 70% -> ~330m, 100% -> ~650m
  const trafficSignalCost = Math.round(signalRatio * signalRatio * 550 + signalRatio * 100);

  // Quiet streets weight (BRouter fastbike consider_traffic scale: 0.0 .. 1.0)
  const considerTraffic = safe.preferQuietStreets ? 0.55 : 0.1;

  return {
    cobblePenalty,
    settPenalty,
    unpavedPenalty,
    badSmoothnessPenalty,
    intermediateSmoothnessPenalty,
    pavingStonesPenalty,
    confirmedSmoothBonus,
    trafficSignalCost,
    considerTraffic,
    allowSteps: safe.allowSteps,
  };
}

/**
 * Generates a BRouter (.brf) bicycle profile tuned for FahrrAdam.
 * Based on BRouter's fastbike access/oneway/highway rules with custom
 * surface smoothness & traffic-signal node penalties.
 */
export function buildBikeProfile(prefs: RoutingPrefs): string {
  const safe = sanitizePrefs(prefs);
  const w = computeProfileWeights(safe);
  const waySignalCost = Math.round(w.trafficSignalCost * 0.5);

  return `# FahrrAdam Smooth Bike Profile (generated)
# Cobblestone aversion: ${safe.cobblestoneAversion}%, Traffic light aversion: ${safe.trafficLightAversion}%
# Avoid paving stones: ${safe.avoidPavingStones}, Quiet streets: ${safe.preferQuietStreets}

---context:global

assign validForBikes = true
assign allow_steps = ${w.allowSteps ? 'true' : 'false'}
assign consider_traffic = ${w.considerTraffic}

assign downhillcost = 20
assign downhillcutoff = 1.5
assign uphillcost = 40
assign uphillcutoff = 1.5

assign totalMass = 90
assign maxSpeed = 40
assign S_C_x = 0.225
assign C_r = 0.01
assign bikerPower = 110

assign turnInstructionMode = 3
assign turnInstructionCatchingRange = 40
assign turnInstructionRoundabouts = true
assign considerTurnRestrictions = true
assign correctMisplacedViaPoints = false
assign processUnusedTags = false

---context:way

assign any_cycleroute
  or route_bicycle_icn=yes or route_bicycle_ncn=yes or route_bicycle_rcn=yes route_bicycle_lcn=yes

assign nodeaccessgranted or any_cycleroute lcn=yes

# Smooth dedicated cycleway surface overrides rough main road surface (e.g. asphalt bike lane next to sett)
assign has_smooth_cycleway = cycleway:surface=asphalt|concrete
assign has_cobble_cycleway = cycleway:surface=cobblestone|sett
assign has_paver_cycleway = cycleway:surface=paving_stones
assign has_unpaved_cycleway = cycleway:surface=gravel|compacted|fine_gravel|unpaved

# Categorize road surface using canonical BRouter lookups.dat values
assign is_cobblestone = surface=cobblestone|stone|pebblestone|grass_paver
assign is_sett = surface=sett
assign is_paving_stones = surface=paving_stones
assign is_unpaved_surface = surface=unpaved|gravel|fine_gravel|compacted|ground|dirt|earth|grass|sand|mud|clay|rock|wood
assign is_smooth_surface = or has_smooth_cycleway surface=asphalt|concrete

assign is_very_rough_smoothness = smoothness=bad|very_bad|horrible|very_horrible|impassable|rough|poor
assign is_intermediate_smoothness = smoothness=intermediate|medium

assign surface_penalty =
  if has_smooth_cycleway then 0
  else if has_cobble_cycleway then ${w.cobblePenalty}
  else if has_unpaved_cycleway then ${w.unpavedPenalty}
  else if has_paver_cycleway then ${w.pavingStonesPenalty}
  else if is_cobblestone then ${w.cobblePenalty}
  else if is_sett then ${w.settPenalty}
  else if is_unpaved_surface then ${w.unpavedPenalty}
  else if is_paving_stones then ${w.pavingStonesPenalty}
  else 0

assign smoothness_penalty =
  if has_smooth_cycleway then 0
  else if is_very_rough_smoothness then ${w.badSmoothnessPenalty}
  else if is_intermediate_smoothness then ${w.intermediateSmoothnessPenalty}
  else 0

# Mild preference for confirmed smooth asphalt/concrete scaled with cobblestone aversion
assign confirmed_smooth_bonus = if is_smooth_surface then 0 else ${w.confirmedSmoothBonus}

assign ispaved = or is_smooth_surface or surface=paved|paving_stones|sett smoothness=excellent|good|very_good
assign isunpaved = or is_unpaved_surface and ( not ispaved ) ( not and surface= smoothness= )

assign turncost = if junction=roundabout then 0 else 65
assign initialclassifier = if route=ferry then 1 else if crossing=traffic_signals then 2 else 0
assign initialcost = if route=ferry then 8000 else if crossing=traffic_signals then ${waySignalCost} else 0

assign defaultaccess
       switch access=
              (
                if motorroad=yes then false
                else if highway=motorway|motorway_link then false
                else true
              )
              switch or access=private access=no
                     false
                     true

assign bikeaccess =
       switch bicycle=
              switch bicycle_road=yes
                 true
                 switch vehicle=
                        ( if highway=footway then false else defaultaccess )
                        not vehicle=private|no
              not or bicycle=private or bicycle=no or bicycle=dismount bicycle=use_sidepath

assign footaccess =
       or bicycle=dismount
          switch foot=
                 defaultaccess
                 not or foot=private or foot=no foot=use_sidepath

assign accesspenalty
       switch bikeaccess
              0
              switch footaccess
                     5
                     switch any_cycleroute
                            15
                            switch bicycle=use_sidepath
                                   25
                                   10000

assign badoneway =
       if reversedirection=yes then
         if oneway:bicycle=yes then true
         else if oneway= then junction=roundabout
         else oneway=yes|true|1
       else oneway=-1

assign hascycleway = not
  and ( or cycleway= cycleway=no|none ) and ( or cycleway:left= cycleway:left=no ) and ( or cycleway:right= cycleway:right=no ) ( or cycleway:both= cycleway:both=no )

assign onewaypenalty =
       if ( badoneway ) then
       (
         if (
           and hascycleway
           or and cycleway:left=lane|track|shared_lane|share_busway
                  cycleway:left:oneway=no|-1
           or and cycleway:right=lane|track|shared_lane|share_busway
                  cycleway:right:oneway=no|-1
           or and cycleway:both=lane|track|shared_lane|share_busway
                  or cycleway:left:oneway=no|-1
                     cycleway:right:oneway=no|-1
           or cycleway=opposite|opposite_lane|opposite_track
           or cycleway:left=opposite|opposite_lane|opposite_track
              cycleway:right=opposite|opposite_lane|opposite_track
         ) then 0
         else if ( oneway:bicycle=no ) then 0
         else if ( not footaccess ) then 100
         else if ( junction=roundabout|circular ) then 60
         else if ( highway=primary|primary_link ) then 50
         else if ( highway=secondary|secondary_link ) then 30
         else if ( highway=tertiary|tertiary_link ) then 20
         else 6.0
       )
       else 0.0

assign trafficpenalty =
      if not consider_traffic then 0
      else
      min switch hascycleway 0.25 100
      if   estimated_traffic_class=|1|2 then 0
      else if estimated_traffic_class=3 then multiply 0.35 consider_traffic
      else if estimated_traffic_class=4 then multiply 0.70 consider_traffic
      else if estimated_traffic_class=5 then multiply 1.15 consider_traffic
      else if estimated_traffic_class=6|7 then multiply 1.80 consider_traffic
      else 0

assign isresidentialorliving = or highway=residential|living_street living_street=yes

assign base_highway_cost =
  switch or highway=motorway highway=motorway_link    10000
  switch or highway=trunk highway=trunk_link          10
  switch or highway=primary highway=primary_link      switch hascycleway 1.15 1.45
  switch or highway=secondary highway=secondary_link  switch hascycleway 1.05 1.25
  switch or highway=tertiary highway=tertiary_link    1.05
  switch    highway=unclassified                      1.05
  switch    highway=pedestrian                        switch hascycleway 1.3 4.5
  switch    highway=steps                             switch allow_steps 120 10000
  switch    route=ferry                               5.67
  switch    highway=bridleway                         5
  switch    highway=cycleway                          0.95
  switch    bicycle_road=yes                          0.95
  switch    isresidentialorliving                     1.05
  switch    highway=service                           1.2
  switch or highway=track or highway=road or highway=path highway=footway
   switch tracktype=grade1 1.1
   switch tracktype=grade2 2.5
   switch tracktype=grade3 8.0
   switch tracktype=grade4 16.0
   switch tracktype=grade5 25.0
   switch or bicycle=designated bicycle_road=yes 1.05
   switch ispaved 1.6 3.5
  10.0

assign costfactor
  switch and highway= not route=ferry  10000
  switch or highway=proposed highway=abandoned 10000
  switch highway=construction 10000
  min 9999
  add max onewaypenalty accesspenalty
  add trafficpenalty
  add surface_penalty
  add smoothness_penalty
  add confirmed_smooth_bonus
  base_highway_cost

assign priorityclassifier =
  if      ( highway=motorway                         ) then 30
  else if ( highway=motorway_link                    ) then 29
  else if ( highway=trunk                            ) then 28
  else if ( highway=trunk_link                       ) then 27
  else if ( highway=primary                          ) then 26
  else if ( highway=primary_link                     ) then 25
  else if ( highway=secondary                        ) then 24
  else if ( highway=secondary_link                   ) then 23
  else if ( highway=tertiary                         ) then 22
  else if ( highway=tertiary_link                    ) then 21
  else if ( highway=unclassified                     ) then 20
  else if ( isresidentialorliving                    ) then 6
  else if ( highway=service                          ) then 6
  else if ( highway=cycleway                         ) then 6
  else if ( or bicycle=designated bicycle_road=yes   ) then 6
  else if ( highway=track                            ) then if tracktype=grade1 then 6 else 4
  else if ( highway=bridleway|road|path|footway      ) then 4
  else if ( highway=steps                            ) then 2
  else if ( highway=pedestrian                       ) then 2
  else 0

assign isbadoneway = not equal onewaypenalty 0
assign isgoodoneway = if reversedirection=yes then oneway=-1
                      else if oneway= then junction=roundabout else oneway=yes|true|1
assign isroundabout = junction=roundabout
assign islinktype = highway=motorway_link|trunk_link|primary_link|secondary_link|tertiary_link
assign isgoodforcars = if greater priorityclassifier 6 then true
                  else if ( or isresidentialorliving highway=service ) then true
                  else if ( and highway=track tracktype=grade1 ) then true
                  else false

assign classifiermask add          isbadoneway
                      add multiply isgoodoneway   2
                      add multiply isroundabout   4
                      add multiply islinktype     8
                          multiply isgoodforcars 16

# Ensure smoothness, cycleway:surface, footway=crossing, and crossing=traffic_signals appear in GeoJSON messages
assign dummyUsage = or smoothness= or cycleway:surface= or footway=crossing crossing=traffic_signals

---context:node

assign defaultaccess
       switch access=
              1
              switch or access=private access=no
                     0
                     1

assign bikeaccess
       or nodeaccessgranted=yes
          switch bicycle=
                 switch vehicle=
                        defaultaccess
                        switch or vehicle=private vehicle=no
                               0
                               1
                 switch or bicycle=private or bicycle=no bicycle=dismount
                        0
                        1

assign footaccess
       or bicycle=dismount
          switch foot=
                 defaultaccess
                 switch or foot=private foot=no
                        0
                        1

assign is_signal =
       or highway=traffic_signals
          or ( and highway=crossing crossing=traffic_signals )
             crossing=traffic_signals

assign initialcost
       add ( if is_signal then ${w.trafficSignalCost} else 0 )
       switch bikeaccess
              0
              switch footaccess
                     300
                     1000000
`;
}

/**
 * Generates a BRouter (.brf) pedestrian / walking profile tuned for FahrrAdam.
 * Supports step-free / stroller walking, smooth surface preference, quiet streets/parks,
 * and traffic-signal avoidance without bicycle one-way or car turn restrictions.
 */
export function buildPedestrianProfile(prefs: RoutingPrefs): string {
  const safe = sanitizePrefs(prefs);
  const w = computeProfileWeights(safe);
  // Walking speed is ~4x slower than cycling, so scale virtual-meter signal detour
  // cost to ~35% of bike cost to avoid excessive multi-kilometer walking detours.
  const walkSignalCost = Math.round(w.trafficSignalCost * 0.35);
  const waySignalCost = Math.round(walkSignalCost * 0.5);

  return `# FahrrAdam Smooth Pedestrian Profile (generated)
# Cobblestone aversion: ${safe.cobblestoneAversion}%, Traffic light aversion: ${safe.trafficLightAversion}%
# Avoid paving stones: ${safe.avoidPavingStones}, Quiet streets: ${safe.preferQuietStreets}, Allow steps: ${safe.allowSteps}

---context:global

assign validForFoot = true
assign allow_steps = ${w.allowSteps ? 'true' : 'false'}
assign consider_traffic = ${w.considerTraffic}

assign downhillcost = 15
assign downhillcutoff = 4
assign uphillcost = 35
assign uphillcutoff = 4

assign totalMass = 80
assign maxSpeed = 6
assign S_C_x = 0.5
assign C_r = 0.01
assign bikerPower = 60

assign turnInstructionMode = 3
assign turnInstructionCatchingRange = 20
assign turnInstructionRoundabouts = true
assign considerTurnRestrictions = false
assign correctMisplacedViaPoints = false
assign processUnusedTags = false

---context:way

# Categorize surface using canonical BRouter lookups.dat values
assign is_cobblestone = surface=cobblestone|stone|pebblestone|grass_paver
assign is_sett = surface=sett
assign is_paving_stones = surface=paving_stones
assign is_unpaved_surface = surface=unpaved|gravel|fine_gravel|compacted|ground|dirt|earth|grass|sand|mud|clay|rock|wood
assign is_smooth_surface = surface=asphalt|concrete

assign is_very_rough_smoothness = smoothness=bad|very_bad|horrible|very_horrible|impassable|rough|poor
assign is_intermediate_smoothness = smoothness=intermediate|medium

assign surface_penalty =
  if is_cobblestone then ${w.cobblePenalty}
  else if is_sett then ${w.settPenalty}
  else if is_unpaved_surface then ${w.unpavedPenalty}
  else if is_paving_stones then ${w.pavingStonesPenalty}
  else 0

assign smoothness_penalty =
  if is_very_rough_smoothness then ${w.badSmoothnessPenalty}
  else if is_intermediate_smoothness then ${w.intermediateSmoothnessPenalty}
  else 0

# Mild preference for confirmed smooth asphalt/concrete scaled with cobblestone aversion
assign confirmed_smooth_bonus = if is_smooth_surface then 0 else ${w.confirmedSmoothBonus}

assign ispaved = or is_smooth_surface or surface=paved|paving_stones|sett smoothness=excellent|good|very_good

assign turncost = if junction=roundabout then 0 else 15
assign initialclassifier = if route=ferry then 1 else if crossing=traffic_signals then 2 else 0
assign initialcost = if route=ferry then 8000 else if crossing=traffic_signals then ${waySignalCost} else 0

assign foot_explicit_yes = foot=yes|designated|permissive

assign defaultaccess =
  if access= then
    (
      if motorroad=yes then false
      else if highway=motorway|motorway_link then false
      else if highway=trunk|trunk_link then false
      else true
    )
  else if or access=private access=no then false
  else true

assign footaccess =
  if foot= then defaultaccess
  else if foot_explicit_yes then true
  else if foot=no|private|use_sidepath then false
  else defaultaccess

assign accesspenalty =
  if footaccess then 0
  else if foot=use_sidepath then 50
  else 10000

assign has_sidewalk = sidewalk=yes|both|left|right|separate
assign no_sidewalk = sidewalk=no|none
assign isresidentialorliving = or highway=residential|living_street living_street=yes

# Prefer parks, footways, and quiet residential streets over high-traffic arterials
assign trafficpenalty =
  if not consider_traffic then 0
  else if highway=footway|pedestrian|path|corridor then 0
  else if isresidentialorliving then 0
  else
  if   estimated_traffic_class=|1|2 then 0
  else if estimated_traffic_class=3 then multiply 0.45 consider_traffic
  else if estimated_traffic_class=4 then multiply 0.90 consider_traffic
  else if estimated_traffic_class=5 then multiply 1.50 consider_traffic
  else if estimated_traffic_class=6|7 then multiply 2.20 consider_traffic
  else 0

assign base_highway_cost =
  switch highway=motorway|motorway_link              10000
  switch highway=trunk|trunk_link                    switch foot_explicit_yes 4.0 10000
  switch highway=steps                               switch allow_steps 1.6 10000
  switch highway=elevator                            1.5
  switch route=ferry                                 5.67
  switch highway=footway                             switch footway=crossing 1.05 1.0
  switch highway=pedestrian                          1.0
  switch highway=corridor                            1.15
  switch isresidentialorliving                       1.08
  switch highway=path                                switch foot_explicit_yes 1.0 switch ispaved 1.05 1.35
  switch highway=unclassified                        1.2
  switch highway=service                             1.22
  switch highway=tertiary|tertiary_link              switch has_sidewalk 1.25 switch no_sidewalk 2.2 1.38
  switch highway=secondary|secondary_link            switch has_sidewalk 1.40 switch no_sidewalk 3.5 1.75
  switch highway=primary|primary_link                switch has_sidewalk 1.60 switch no_sidewalk 6.0 2.50
  switch highway=cycleway                            switch foot_explicit_yes 1.15 4.5
  switch highway=bridleway                           switch foot_explicit_yes 1.35 3.0
  switch or highway=track highway=road
    switch tracktype=grade1 1.08
    switch tracktype=grade2 1.35
    switch tracktype=grade3 1.9
    switch tracktype=grade4 2.8
    switch tracktype=grade5 4.0
    switch ispaved 1.12 1.55
  4.0

assign costfactor
  switch and highway= not route=ferry  10000
  switch or highway=proposed highway=abandoned 10000
  switch highway=construction 10000
  min 9999
  add accesspenalty
  add trafficpenalty
  add surface_penalty
  add smoothness_penalty
  add confirmed_smooth_bonus
  base_highway_cost

assign priorityclassifier =
  if      ( highway=motorway                         ) then 30
  else if ( highway=motorway_link                    ) then 29
  else if ( highway=trunk                            ) then 28
  else if ( highway=trunk_link                       ) then 27
  else if ( highway=primary                          ) then 26
  else if ( highway=primary_link                     ) then 25
  else if ( highway=secondary                        ) then 24
  else if ( highway=secondary_link                   ) then 23
  else if ( highway=tertiary                         ) then 22
  else if ( highway=tertiary_link                    ) then 21
  else if ( highway=unclassified                     ) then 20
  else if ( isresidentialorliving                    ) then 8
  else if ( highway=pedestrian                       ) then 8
  else if ( highway=footway                          ) then 6
  else if ( highway=service                          ) then 6
  else if ( highway=path                             ) then 5
  else if ( highway=track                            ) then if tracktype=grade1 then 6 else 4
  else if ( highway=cycleway|bridleway|road          ) then 4
  else if ( highway=steps|corridor|elevator          ) then 3
  else 0

assign isroundabout = junction=roundabout
assign islinktype = highway=motorway_link|trunk_link|primary_link|secondary_link|tertiary_link
assign isgoodforcars = if greater priorityclassifier 8 then true else false

assign classifiermask add multiply isroundabout   4
                      add multiply islinktype     8
                          multiply isgoodforcars 16

# Ensure smoothness, surface, footway=crossing, and crossing=traffic_signals appear in GeoJSON messages
assign dummyUsage = or smoothness= or surface= or footway=crossing crossing=traffic_signals

---context:node

assign defaultaccess
       switch access=
              1
              switch or access=private access=no
                     0
                     1

assign footaccess
       switch foot=
              defaultaccess
              switch foot=yes|designated|permissive
                     1
                     switch or foot=private foot=no
                            0
                            defaultaccess

assign is_signal =
       or highway=traffic_signals
          or ( and highway=crossing crossing=traffic_signals )
             crossing=traffic_signals

assign initialcost
       add ( if is_signal then ${walkSignalCost} else 0 )
       switch footaccess
              0
              1000000
`;
}

/**
 * Generates a complete, valid BRouter (.brf) profile tuned for FahrrAdam
 * in either bicycle ('bike') or pedestrian ('walk') mode.
 */
export function buildFahrrAdamProfile(prefs: RoutingPrefs): string {
  const safe = sanitizePrefs(prefs);
  return safe.travelMode === 'walk'
    ? buildPedestrianProfile(safe)
    : buildBikeProfile(safe);
}

/** Stable cache key for a given preference combination */
export function prefsCacheKey(prefs: RoutingPrefs): string {
  const safe = sanitizePrefs(prefs);
  return [
    safe.travelMode,
    Math.round(safe.cobblestoneAversion),
    Math.round(safe.trafficLightAversion),
    safe.avoidPavingStones ? 1 : 0,
    safe.preferQuietStreets ? 1 : 0,
    safe.allowSteps ? 1 : 0,
  ].join('-');
}
