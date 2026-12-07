import type { Catalog } from "./contracts.js";

/**
 * Curated v1 Catalog of verified Czech mountain HLS Spots.
 *
 * Order is significant: Spots are grouped by region in tour order
 * (Krkonoše → Krušné hory → Jeseníky → Beskydy), preserving fixed Catalog
 * order within each region. Stream URLs and ČHMÚ WSIs come from the verified
 * research report on branch `research/czech-hls-ipcamlive-streams`.
 */
export const CATALOG: Catalog = {
  spots: [
    // Krkonoše
    {
      id: "lysa-hora-rokytnice",
      name: "Lysá hora (Rokytnice n. J.)",
      region: "Krkonoše",
      elevationMeters: 1312,
      operator: "NETAIR, s.r.o.",
      feed: {
        type: "live",
        url: "https://cams-1.netair.net/nhr-rokytnice-nad-jizerou-lysa-hora/index.m3u8",
      },
      weatherStationId: "0-203-0-11640",
      snowStationId: "0-203-0-10501021001",
    },
    {
      id: "dvoracky-panorama",
      name: "Dvoračky Panorama",
      region: "Krkonoše",
      elevationMeters: 1140,
      operator: "NETAIR, s.r.o.",
      feed: {
        type: "live",
        url: "https://cams-1.netair.net/dvoracky-panorama/index.m3u8",
      },
      weatherStationId: "0-203-0-11640",
      snowStationId: "0-203-0-10501021001",
    },
    {
      id: "cerny-dul-lanovka",
      name: "Černý Důl – Lanovka",
      region: "Krkonoše",
      elevationMeters: 680,
      operator: "NETAIR, s.r.o.",
      feed: {
        type: "live",
        url: "https://cams-1.netair.net/cerny-dul-lanovka/index.m3u8",
      },
      weatherStationId: "0-203-0-11637",
      snowStationId: "0-203-0-10102004001",
    },
    {
      id: "paseky-nad-jizerou-lanovka",
      name: "Paseky nad Jizerou – Lanovka",
      region: "Krkonoše",
      elevationMeters: 740,
      operator: "NETAIR, s.r.o.",
      feed: {
        type: "live",
        url: "https://cams-1.netair.net/paseky-nad-jizerou-vlek-lanovka/index.m3u8",
      },
      weatherStationId: "0-203-0-11606",
      snowStationId: "0-203-0-10501066001",
    },
    {
      id: "vysoke-nad-jizerou-sachty",
      name: "Vysoké n. J. – Šachty",
      region: "Krkonoše",
      elevationMeters: 660,
      operator: "NETAIR, s.r.o.",
      feed: {
        type: "live",
        url: "https://cams-1.netair.net/skiareal-sachty-petruskovy-vrchy/index.m3u8",
      },
      weatherStationId: "0-203-0-11606",
      snowStationId: "0-203-0-10501078001",
    },

    // Krušné hory
    {
      id: "klinovec-ptz-jachymovska",
      name: "Klínovec – PTZ Jáchymovská",
      region: "Krušné hory",
      elevationMeters: 1244,
      operator: "Skiareál Klínovec",
      feed: {
        type: "live",
        url: "https://stream.mycrony.cz/webcam/klinovec_ptz4_jach.m3u8",
      },
      weatherStationId: "0-203-0-11420",
      snowStationId: "0-203-0-11430",
    },
    {
      id: "klinovec-premostena",
      name: "Klínovec – Přemostěná",
      region: "Krušné hory",
      elevationMeters: 1200,
      operator: "Skiareál Klínovec",
      feed: {
        type: "live",
        url: "https://stream.mycrony.cz/webcam/premostena.m3u8",
      },
      weatherStationId: "0-203-0-11420",
      snowStationId: "0-203-0-11430",
    },
    {
      id: "bozi-dar-novako",
      name: "Boží Dar – Novako",
      region: "Krušné hory",
      elevationMeters: 1028,
      operator: "Skiareál Novako",
      feed: {
        type: "live",
        url: "https://cdn.rete.cz/novakoSKI-bozak-areal.m3u8",
      },
      weatherStationId: "0-203-0-11420",
      snowStationId: "0-203-0-11302058001",
    },
    {
      id: "sport-areal-kliny",
      name: "Sport areál Klíny",
      region: "Krušné hory",
      elevationMeters: 750,
      operator: "Sport areál Klíny",
      feed: {
        type: "live",
        url: "https://kliny.e.smartcams.cz/smartcam-kliny/2.smil/playlist.m3u8",
      },
      weatherStationId: "0-203-0-11432",
      snowStationId: "0-203-0-11401020001",
    },

    // Jeseníky
    {
      id: "praded-vysilac",
      name: "Praděd – Vysílač",
      region: "Jeseníky",
      elevationMeters: 1491,
      operator: "WebCamLive.cz",
      feed: {
        type: "live",
        url: "https://media.webcamlive.cz/webcamlive/streams/cam547.m3u8",
      },
      weatherStationId: "0-203-0-11735",
      snowStationId: "0-203-0-20201004002",
    },
    {
      id: "cervenohorske-sedlo-modra",
      name: "Červenohorské sedlo – Modrá",
      region: "Jeseníky",
      elevationMeters: 1013,
      operator: "WebCamLive.cz",
      feed: {
        type: "live",
        url: "https://media.webcamlive.cz/webcamlive/streams/cam815.m3u8",
      },
      weatherStationId: "0-203-0-11735",
      snowStationId: "0-203-0-20404066002",
    },
    {
      id: "ramzova-horni-sjezdovka",
      name: "Ramzová – Horní sjezdovka",
      region: "Jeseníky",
      elevationMeters: 850,
      operator: "WebCamLive.cz",
      feed: {
        type: "live",
        url: "https://media.webcamlive.cz/webcamlive/streams/cam131.m3u8",
      },
      weatherStationId: "0-20000-0-11730",
      snowStationId: "0-203-0-41001017002",
    },
    {
      id: "skipark-filipovice-horni-stanice",
      name: "Skipark Filipovice – Horní st.",
      region: "Jeseníky",
      elevationMeters: 840,
      operator: "WebCamLive.cz",
      feed: {
        type: "live",
        url: "https://media.webcamlive.cz/webcamlive/streams/cam911.m3u8",
      },
      weatherStationId: "0-203-0-11731",
      snowStationId: "0-203-0-20404066002",
    },

    // Beskydy
    {
      id: "skiareal-karolinka-ptz",
      name: "Skiareál Karolinka – PTZ",
      region: "Beskydy",
      elevationMeters: 550,
      operator: "WebCamLive.cz",
      feed: {
        type: "live",
        url: "https://media.webcamlive.cz/webcamlive/streams/cam48.m3u8",
      },
      weatherStationId: "0-203-0-11794",
      snowStationId: "0-203-0-41101014001",
    },
  ],
};
