/* Sample channels, programmes and films for "Proovi näidisandmetega".
   All names are made up; nothing here comes from Telia. */
(function (global) {
  'use strict';

  var CHANNELS = [
    { id: 1, number: 1, name: 'Kanal Üks', color: '#990AE3', genre: 'news' },
    { id: 2, number: 2, name: 'Kanal Kaks', color: '#C461F7', genre: 'mix' },
    { id: 3, number: 3, name: 'Uudised 24', color: '#5E0092', genre: 'news' },
    { id: 4, number: 4, name: 'Sport Pluss', color: '#1F8A70', genre: 'sport' },
    { id: 5, number: 5, name: 'Filmikanal', color: '#B23A48', genre: 'film' },
    { id: 6, number: 6, name: 'Dokumentaal', color: '#2E6DB4', genre: 'doc' },
    { id: 7, number: 7, name: 'Lastekanal', color: '#E58E26', genre: 'kids', kids: true },
    { id: 8, number: 8, name: 'Muusika TV', color: '#8E44AD', genre: 'music' },
    { id: 9, number: 9, name: 'Kodu ja Aed', color: '#27AE60', genre: 'life' },
    { id: 10, number: 10, name: 'Ajalugu', color: '#7F6A4E', genre: 'doc', locked: true },
    { id: 11, number: 11, name: 'Multikad', color: '#F2B134', genre: 'kids', kids: true },
    { id: 12, number: 12, name: 'Loodus HD', color: '#16A085', genre: 'doc' }
  ];

  var TITLES = {
    news: ['Hommikuuudised', 'Päevakaja', 'Maailm täna', 'Ilm', 'Õhtuuudised', 'Arutelu'],
    mix: ['Telemäng', 'Kodused lood', 'Õhtusöök kell 7', 'Komöödiasari', 'Jutusaade', 'Nädala parimad'],
    sport: ['Jalgpall: liiga', 'Korvpall otse', 'Spordiuudised', 'Kergejõustik', 'Tennis', 'Spordistuudio'],
    film: ['Põhjala öö', 'Viimane rong', 'Suvi saarel', 'Linn vihmas', 'Tuletorn', 'Kaugel kodust'],
    doc: ['Mere saladused', 'Vanad linnad', 'Teadus lähedalt', 'Metsa elu', 'Insenerid', 'Kosmos'],
    kids: ['Väike rebane', 'Robotisõbrad', 'Muinasjutt', 'Joonistame', 'Seiklusmets', 'Õhtujutt'],
    music: ['Hitid', 'Kontsert', 'Klassika tund', 'Uus muusika', 'Videod', 'Öömuusika'],
    life: ['Aiapidaja', 'Remondimehed', 'Kokasaade', 'Reisijutud', 'Kodukujundus', 'Toidukool']
  };

  // Programmes every 30-90 minutes from yesterday 00:00 to 3 days ahead.
  function programmesFor(channel, fromMs, toMs) {
    var titles = TITLES[channel.genre] || TITLES.mix;
    var day = new Date(fromMs); day.setHours(0, 0, 0, 0);
    var t = day.getTime();
    var i = channel.id * 7;
    var list = [];
    while (t < toMs) {
      var lengths = [30, 45, 60, 60, 90];
      var len = lengths[(i * 3 + channel.id) % lengths.length] * 60000;
      if (t + len > fromMs) {
        list.push({
          id: channel.id * 100000 + i,
          channelId: channel.id,
          title: titles[i % titles.length],
          startAt: t,
          endAt: t + len,
          description: 'Näidissaade. Päris saatekava tuleb Telia teenusest pärast sisselogimist.',
          catchup: true
        });
      }
      t += len; i++;
    }
    return list;
  }

  var FILMS = [
    'Põhjala öö', 'Viimane rong', 'Suvi saarel', 'Linn vihmas', 'Tuletorn', 'Kaugel kodust',
    'Klaasmaja', 'Talvised teed', 'Sõprade suvi', 'Vari', 'Kaks venda', 'Hilisõhtu'
  ].map(function (title, n) {
    return {
      id: 5000 + n, type: 'vod', title: title, year: 2015 + (n % 10),
      duration: 85 + (n * 7) % 50,
      hue: (n * 37) % 360,
      description: 'Näidisfilm. Päris valik tuleb Telia teenusest pärast sisselogimist.'
    };
  });

  var SERIES = ['Kodused lood', 'Insenerid', 'Mere saladused', 'Seiklusmets', 'Aiapidaja', 'Komöödiasari']
    .map(function (title, n) {
      return { id: 6000 + n, type: 'series', title: title, seasons: 1 + n % 4, hue: (n * 53 + 200) % 360,
        description: 'Näidissari.' };
    });

  var KIDS = ['Väike rebane', 'Robotisõbrad', 'Muinasjutt', 'Joonistame', 'Seiklusmets', 'Õhtujutt']
    .map(function (title, n) {
      return { id: 7000 + n, type: 'vod', title: title, kidsFilter: ['lastefilmid', 'lastelavastused', 'multikad'][n % 3],
        hue: (n * 41 + 20) % 360, description: 'Näidis lastesaade.' };
    });

  var USERS = [
    { id: 'u1', name: 'Pere', color: '#990AE3' },
    { id: 'u2', name: 'Lapsed', color: '#E58E26', kids: true },
    { id: 'u3', name: 'Külaline', color: '#2E6DB4' }
  ];

  global.DEMO = {
    channels: CHANNELS,
    programmesFor: programmesFor,
    films: FILMS,
    series: SERIES,
    kids: KIDS,
    users: USERS,
    demoPin: '1234'
  };
})(window);
