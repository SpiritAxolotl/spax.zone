const fs = require("fs");
require("dotenv").config();
const { ToadScheduler, SimpleIntervalJob, Task, AsyncTask } = require("toad-scheduler");
const { parseHTML } = require("linkedom");
const { defaultHTML, detectParkedDomain } = require("./parked-domain-detection.js");

/**
 * progress represented by [0-1) so the general order is maintained when new sites are added
 */
let progress = 0;
const scheduler = new ToadScheduler();
const dataDirectory = `./data`;
const horseProgressFile = `${dataDirectory}/horseProgress.txt`;
const repoLink = "https://spax.zone/repo/tests/horse";
const everyHorseLink = "https://every.horse/horse.json";
const everyHorseBackupFile = `${dataDirectory}/every_horse.json`;
/**
 * WILL NOT HAVE .horse AFTER EVERY LINK
 */
let horseList = ["every"];
const ARCHIVE_ACCESS_KEY = process.env.HORSE_ROTATE_ARCHIVE_ACCESS_KEY;
const ARCHIVE_SECRET_KEY = process.env.HORSE_ROTATE_ARCHIVE_SECRET_KEY;

const horseDataFilepath = `${dataDirectory}/horse_data.json`;

let horseData = {};
let sortedHorseDataKeys = [];
const defaultHorseDomainData = { status: "unvisited" };

const createAnsiHyperlink = (url, text) => {
  return `\u001b]8;;${url}\u001b\\${text}\u001b]8;;\u001b\\`;
};

const getHTMLFile = async (link, local, ua) => {
  let userAgent = repoLink;
  if (ua) userAgent = `${ua} (${repoLink})`;
  try {
    const headers = new Headers({
      "Accept": "text/html",
      "Content-Type": "text/html",
      "User-Agent": userAgent
    });
    
    const response = await fetch(link, {
      method: "GET",
      headers: headers
    });
    if (response.ok)
      return await response.text();
  } catch (err) {
    throw err;
  }
  if (local) {
    try {
      const data = await fs.promises.readFile(local, "utf8");
      return data;
    } catch (err) {
      if (err.code !== "ENOENT") {
        throw err;
      }
    }
  }
};

const getJSONFile = async (link) => {
  try {
    const headers = new Headers({
      "Accept": "application/json",
      "Content-Type": "application/json",
      "User-Agent": `Spax's Daily Horselist Fetch (${repoLink})`
    });
    
    const response = await fetch(link, {
      method: "GET",
      headers: headers
    });
    if (response.ok)
      return await response.json();
  } catch (err) {
    throw err; //lmao
  }
};

//for transparency, this method was written by claude.ai, based off of my old code which wasn't as good
//i edited out the comments and tweaked it to my own preferences
//my old code can be found in this gist: https://gist.github.com/SpiritAxolotl/a8bbe4dea39eedb4a750c66702a44a7f
const sortHorseList = (list=[]) => {
  return list.toSorted((a, b) => {
    const aMatch = a.match(/((?:[\w_-]+\.)*)((?:[\w_-]+\.)[\w_-]+)/);
    const bMatch = b.match(/((?:[\w_-]+\.)*)((?:[\w_-]+\.)[\w_-]+)/);
    
    if (!aMatch || !bMatch) {
      return a.localeCompare(b);
    }
    
    const aDomain = aMatch[2];
    const bDomain = bMatch[2];
    
    if (aDomain !== bDomain) {
      return aDomain.localeCompare(bDomain);
    }
    
    const aSub = aMatch[1];
    const bSub = bMatch[1];
    
    if (aSub === "" && bSub !== "") {
      return -1;
    }
    if (aSub !== "" && bSub === "") {
      return 1;
    }
    
    if (aSub !== "" && bSub !== "") {
      const aSubParts = aSub.split(".").filter(part => part !== "");
      const bSubParts = bSub.split(".").filter(part => part !== "");
      
      const minLength = Math.min(aSubParts.length, bSubParts.length);
      
      for (let i = 0; i < minLength; i++) {
        const aSubPart = aSubParts[aSubParts.length - 1 - i];
        const bSubPart = bSubParts[bSubParts.length - 1 - i];
        
        if (aSubPart !== bSubPart) {
          return aSubPart.localeCompare(bSubPart);
        }
      }
      
      return aSubParts.length - bSubParts.length;
    }
    return a.localeCompare(b);
  });
};

const incrementProgress = (sld="") => {
  if (sld !== "") return sortedHorseDataKeys.indexOf(sld);
  const len = sortedHorseDataKeys.length;
  let p = Math.round(progress * len); //integer value of percentage (___/length)
  while (sortedHorseDataKeys[p].status === "dead" && !horseList.includes(sortedHorseDataKeys[p]))
    p++; //skip dead horses
  progress = ((p+1)%len)/len;
  fs.writeFileSync(horseProgressFile, `${progress}`);
  return p;
};

/*const parseHorseListSite = (document=parseHTML(defaultHTML).document) => {
  let list = [];
  const stats = document.querySelector(`main.page-content div.wrapper div.home p:nth-of-type(2)`).textContent
    .match(/There are currently (\d+) horse domains. \(Last checked at: (\d{1,2} [A-Z][a-z]*, \d{1,})\)/);
  list = Array.from(document.querySelectorAll(`#the-list + p > a`))
    .map(a => a.textContent.match(/[\w_-]+(?:\.[\w_-]+){0,}/)[0]);
  list.splice(list.findIndex(e=>e==="horse"), 1);
  return list;
};*/

const getHorseFromList = (n) => {
  return `${horseList[n]}.horse`;
};

const fetchHorseList = async () => {
  if (horseList.length > 1)
    console.log("Starting daily fetch of the horselist from every.horse/horse.json...");
  else
    console.log("Fetching horselist from every.horse/horse.json...");
  const horseDomainRegex = /((?:[\w_-]+\.)*[\w_-]+)(?=\.horse)/;
  let originalHorseList = [...horseList];
  try {
    originalHorseList = await getJSONFile(everyHorseLink);
    fs.writeFileSync(everyHorseBackupFile, JSON.stringify(sortHorseList(originalHorseList)));
    console.log("Horselist retreived!\n");
  } catch (err) {
    console.log("Unable to get new horselist. Here's the error:");
    console.error(err);
    if (!fs.existsSync(everyHorseBackupFile)) {
      console.log("Attempting to use backup file...");
      horseList = JSON.parse(fs.readFileSync(everyHorseBackupFile));
      console.log("Backup file used!\n");
    } else return false;
  }
  horseList = originalHorseList
    .filter(e=>e.match(horseDomainRegex)) //filters to those that will match the next regex
    .map(e=>e.match(horseDomainRegex)[0]); //removes the .horse
  horseList = sortHorseList(horseList);
  for (const horseSLD of horseList)
    horseData[horseSLD] ??= {...defaultHorseDomainData};
  sortedHorseDataKeys = sortHorseList(Object.keys(horseData));
  fs.writeFileSync(`./${horseDataFilepath}`, JSON.stringify(horseData));
  return true;
};

const horseRotate = async (params={sld:"", firstRun:false}) => {
  let p = 0;
  
  // using documentation from https://docs.google.com/document/d/1Nsv52MvSjbLb2PCpHlat0gkzw0EvtSgpKHu4mk0MnrA/edit
  const archiveHorse = async (targetHorse="") => {
    if (!ARCHIVE_ACCESS_KEY || !ARCHIVE_SECRET_KEY || params.firstRun || params.sld) return;
    try {
      const headers = new Headers({
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": `Spax's Periodic Horse Domain Archive (${repoLink})`,
        "Authorization": `${ARCHIVE_ACCESS_KEY}:${ARCHIVE_SECRET_KEY}`,
        "if_not_archived_within": "90d", //3 months
        "delay_wb_availability": 1,
        "capture_all": 1,
        "capture_outlinks": 1,
        "capture_screenshot": 1,
        "skip_first_archive": 1
      });
      
      const response = await fetch("https://web.archive.org/save", {
        method: "POST",
        headers: headers,
        body: `url=http://${targetHorse}.horse`
      });
      if (response.ok)
        return await response.json();
    } catch (err) {
      //throw err;
    }
    //in future have a thing that says whether it archived a page. it'll silently archive for now
  };
  
  const horseUpdate = (status="", updates={}) => {
    horseData[horseList[p]] ??= {};
    const targetHorse = horseData[horseList[p]];
    targetHorse.status = status;
    delete targetHorse.redirect;
    delete targetHorse.statusCode;
    if (status !== "dead") targetHorse.lastVisited = new Date();
    let consoleVerdict = status.substring(0,1).toUpperCase() + status.substring(1);
    switch (status) {
      case "redirect":
        targetHorse.redirect = updates.redirect;
        consoleVerdict += `s to ${updates.redirect}`;
        break;
      case "registered":
        consoleVerdict += " but IP-less";
        break;
      case "down":
        consoleVerdict += " for some reason";
        if (updates.status) {
          consoleVerdict += ` (status ${updates.status})`;
          targetHorse.statusCode = updates.status;
        }
        break;
      case "dead":
        consoleVerdict += " 💀";
        break;
    }
    
    fs.writeFileSync(`./${horseDataFilepath}`, JSON.stringify(horseData));
    console.log(`Verdict: ${consoleVerdict}\n`);
    archiveHorse(targetHorse); //make this a promise in future
  };
  
  const specifiedDomain = typeof params.sld === "string" && params.sld.length > 0;
  if (params.sld === "")
    console.log(`Current progress: ${(progress * 100).toFixed(4)}%`);
  p = incrementProgress(params.sld);
  const horse = specifiedDomain ? `${params.sld}.horse` : getHorseFromList(p);
  console.log(`Current date and time: ${(new Date()).toString()}`);
  console.log("Current horse domain:", /*createAnsiHyperlink(`http://${horse}`, horse),*/ horse);
  
  let document = parseHTML(defaultHTML).document;
  let fetchResponse = new Response();
  try {
    const headers = new Headers({
      "Accept": "text/html",
      "Content-Type": "text/html",
      "User-Agent": `Spax's Periodic Horse Domain Check-Up (${repoLink})`
    });
    
    await fetch(`http://${horse}`, {
      method: "GET",
      headers: headers
    }).then((response) => {
      fetchResponse = response;
      const sameUrlRegex = new RegExp(`^https?:\\/\\/(?:[\\w_-]+\\.)*${horse.replaceAll(".", "\\.")}(?:$|\\/)`);
      if (response.redirected && response.url.match(sameUrlRegex) === null) {
        return horseUpdate({status: "redirect", redirect: response.url});
      } else if (response.ok) {
        return response.text();
      }
      return horseUpdate("down", {status: response.status});
    }).then((html) => {
      if (html && html !== "") {
        /*let quirksMode = false;
        if (!text.match(/^\s*<!DOCTYPE HTML>/i)
          || !text.match(/^\s*<html>[\s\S]*<head>[\s\S]*<\/head>[\s\S]*<body>[\s\S]*<\/body>[\s\S]*<\/html>/i)) {
          quirksMode = true;
        }*/
        const dom = parseHTML(html);
        document = dom.document;
        const url = new URL(fetchResponse.url);
        if (html.includes(`<script>window.onload=function(){window.location.href="/lander"}</script>`)
        || (url.pathname.startsWith("/lander") && document.querySelector(`body > #root:empty`))
        || (url.pathname.startsWith("/defaultsite") && document.querySelector(`body > #partner:empty`))
        || document.querySelector(`meta[http-equiv="Refresh"][content="0;url=defaultsite"]`)
        || document.body.innerText.trim() === "") {
          return horseUpdate("blank");
        }
        const detectMetaRedirect = html.match(/<meta\s+http-equiv=Refresh\s+content="\d+;\s*url=(.+?)"\s*>/i);
        if (detectMetaRedirect !== null) {
          return horseUpdate("redirect", {redirect: detectMetaRedirect[1]});
        }
        const isParked = detectParkedDomain(dom, params.sld);
        if (isParked) {
          return horseUpdate("parked");
        }
        return horseUpdate("actual");
      } else if (html === "") {
        return horseUpdate("blank");
      }
    }).catch((e) => {
      return horseUpdate("registered");
    });
  } catch (err) {
    console.error(err);
  }
};

const tasks = {
  fetchHorseList: new AsyncTask("fetch horselist", _=>fetchHorseList()),
  horseRotate: new Task("horse rotate", _=>horseRotate())
};
const jobs = {
  fetchHorseList: new SimpleIntervalJob({ days: 1 }, tasks.fetchHorseList),
  horseRotate: new SimpleIntervalJob({ minutes: 5, runImmediately: true }, tasks.horseRotate)
};

const restoreProgress = () => {
  const restoreHorseData = () => {
    if (fs.existsSync(horseDataFilepath))
      horseData = JSON.parse(fs.readFileSync(horseDataFilepath));
  };
  if (!fs.existsSync(horseProgressFile))
    fs.writeFileSync(horseProgressFile, `${progress}`);
  else {
    const progressText = fs.readFileSync(horseProgressFile);
    if (progressText.includes("new")) {
      restoreHorseData();
      return true;
    } else if (typeof (+progressText) === "number" && !isNaN(+progressText)) {
      progress = +progressText;
    }
  }
  restoreHorseData();
  return false;
};

const getUnvisitedHorses = () => {
  return sortedHorseDataKeys.filter(horse=>horseData[horse].status === "unvisited");
};

const main = async (params={rebuildCache:false, debugDomain:""}) => {
  if (params.rebuildCache) {
    fs.writeFileSync(horseDataFilepath, `{}`);
  } else if (params.debugDomain !== "") {
    console.log(`Debugging domain ${params.debugDomain}.horse...`);
    await horseRotate({
      sld: params.debugDomain,
      firstRun: false
    });
    return;
  }
  let firstRun = restoreProgress();
  const success = await fetchHorseList();
  const unvisitedHorses = getUnvisitedHorses();
  if (success) {
    if (firstRun || params.rebuildCache || unvisitedHorses.length > 0) {
      if (firstRun)
        console.log("First run detected! Removing the rotation cooldown...\n");
      else if (params.rebuildCache)
        console.log("Rebuilding cache...\n");
      else if (unvisitedHorses.length > 0)
        console.log(`New site${unvisitedHorses.length>1?"s":""} added to the list! Quickly visiting...\n`);
      while (unvisitedHorses.length > 0) {
        await horseRotate({
          sld: unvisitedHorses.shift(),
          firstRun: firstRun
        });
      }
      console.log("Unvisited sites have all been visited! Starting normal rotation...\n");
    }
    for (const job in jobs) {
      scheduler.addSimpleIntervalJob(jobs[job]);
    }
  } else {
    console.log("Unable to fetch the horse list. Terminating program...");
  }
};

if (require.main === module) {
  let debugDomain = "";
  let rebuildCache = false;
  //first arg is the nodejs binary, second is the script path
  if (process.argv.length >= 3 && process.argv[2].match(/^\-\w+/)) {
    const args = [...new Set(process.argv[2].substring(1).split(""))];
    if (args.includes("r")) { //rebuild cache
      rebuildCache = true;
    } else if (args.includes("s") && process.argv[3]) {
      debugDomain = process.argv[3].replace(/\.horse$/, "");
    }
  }
  main({
    rebuildCache: rebuildCache,
    debugDomain: debugDomain
  });
}