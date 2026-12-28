# SamTelTV

Samsungi Tizeniga teleritele ja nutimonitoridele mõeldud mitteametlik katseprojekt. Teleris kuvatakse rakenduse nimeks **Minu TV**.

> [!WARNING]
> **Ainult testimiseks.** Rakendus on eksperimentaalne ja selle töökindlus pole tagatud. Paigaldad ja kasutad rakendust omal vastutusel ning vastutad ise kõigi võimalike tagajärgede eest, sealhulgas andmekao, seadme tõrgete ja võimalike kulude eest.
>
> Rakenduse arendus on pooleli. Arenduse järjepidev jätkumine ega kasutajatugi pole tagatud.

Äpp ei anna teenusele ligipääsu – kasutajal peab olema oma Telia konto ja vastav vaatamisõigus.

## Proovimine ilma kontota

Ava arvutis [index.html](index.html) brauseriga ja vali **Proovi näidisandmetega**. Näidisrežiimis saad liikuda menüüdes ja uurida telekava. Päris telepilti selles režiimis ei näe. Näidisandmete PIN on **1234**.

Kasuta nooleklahve liikumiseks, Enterit valimiseks ja Esc-klahvi tagasiminekuks. Sisselogimisvaatesse naasmiseks ava **Seaded** ja vali sisselogimise võimalus.

## Paigaldamine Samsungi telerisse

Vajad Node.js-i (kontrollitud versiooniga 22.19), Tizen Studiot koos TV Extensioni ja Samsung Certificate Extensioniga ning oma allkirjastamisprofiili. Arvuti ja teler peavad olema samas kohalikus võrgus. Menüüde nimed võivad mudeliti erineda.

1. Laadi lähtekood alla, paki see lahti ja ava projekti kaustas PowerShell. Käivita allolev käsk. See kontrollib koodi, käivitab automaattestid ja kopeerib rakenduse kausta `dist/`. Eraldi npm-pakette pole vaja paigaldada.

   ```powershell
   node tools/build.mjs
   ```

2. Ava teleris **Apps** ja sisesta puldiga **12345**. Lülita sisse **Developer Mode**, sisesta arvuti kohalik IP-aadress ning taaskäivita teler.
3. Lisa teler selle IP-aadressi järgi Tizen Studio **Device Manager → Remote Device Manager** kaudu. Ühenda seade ning leia selle nimi ja seadmetunnus (DUID).
4. Loo **Certificate Manageris** Samsung TV sertifikaadiprofiil ja lisa teleri DUID. Vajadusel vali Device Manageris teleri kontekstimenüüst **Permit to install applications**.
5. Veendu, et käsk `tizen` on PowerShellis kättesaadav. Asenda allolevas näites profiili ja teleri nimi enda omadega. Käivita käsud järjest ning vea korral peatu.

   ```powershell
   $profiil = "MinuProfiil"
   $teler = "MinuTeler"
   New-Item -ItemType Directory -Force -Path target/tizen
   tizen package -t wgt -s $profiil -o target/tizen -- dist
   Copy-Item -LiteralPath 'target/tizen/Minu TV.wgt' -Destination 'target/tizen/MinuTV.wgt' -Force
   tizen install -n MinuTV.wgt -t $teler -- target/tizen
   ```

6. Käivita teleris **Minu TV**. Kui paigaldus ebaõnnestub, kontrolli esmalt seadme ühendust, profiili nime ja sertifikaadile lisatud DUID-i.

## Sisselogimine ja kasutamine

Vali **Logi sisse koodiga**. Skanni telefoniga ekraanil olev QR-kood või ava teleris näidatud aadress. Logi telefonis sisse ja kinnita teleri kood. Kui vaade ei muutu, vali teleris **Kinnitasin telefonis** ja seejärel oma profiil.

| Puldi nupp | Tegevus |
| --- | --- |
| Nooled, OK ja Tagasi | Liigu menüüs, kinnita valik või mine tagasi |
| ↑ / ↓ otsepildis | Vaheta kanalit |
| ← / → otsepildis | Ava kanaliloend või telekava |
| Lühike OK otsepildis | Ava peamenüü |
| Pikk OK otsepildis | Alusta käimasoleva saate järelvaatamist pausilt, kui see on saadaval |
| OK järelvaatamises | Peata või jätka esitust |
| ← / → järelvaatamises | Keri 10 sekundit tagasi või edasi |
| ↓ järelvaatamises | Ava esitusvalikud |

Kõigi mudelite, kanalite, kaitstud video, järelvaatamise ja subtiitrite toimimine pole tagatud. Teenuse muudatused võivad rakenduse töö katkestada.

## Pärast katsetamist

Rakendus salvestab seadmesse eelistused ja juhuslikult loodud seadmetunnuse. Seanss võib järgmisel käivitamisel taastuda. Vali **Seaded → Tagasi sisselogimisse** ja lõpeta seanss ka teenusepakkuja lehel. Ühiskasutuses seadmest eemalda pärast katsetamist rakendus. Kui arendajarežiimi enam vaja pole, lülita see välja.

Ära jaga sidumiskoode, QR-koode, seansiandmeid, sertifikaate ega privaatvõtmeid. Veast teatades lisa teleri mudel, tarkvaraversioon ja vea kordamise sammud. Eemalda kuvatõmmistelt isikuandmed.

## Kolmandate osapoolte teegid

Rakendus sisaldab teeke [hls.js 1.7.4](vendor/hls-LICENSE.txt) ja [Shaka Player 4.15.67](vendor/shaka-LICENSE.txt). Teekide litsentsid ja autoriõiguste teated asuvad kaustas `vendor/`.
