#!/usr/bin/env python3
"""South African Public-Sector, Institution & Company Multi-Portal Job Scraper.

Traverses:
  1. National & Provincial Public Sector Hubs:
     - DPSA (central hub: dpsa.gov.za / vacancy-circular)
     - Limpopo Provincial e-Recruitment (erecruitment.limpopo.gov.za)
     - Eastern Cape Provincial e-Recruitment (erecruitment.ecotp.gov.za)
     - Gauteng, Western Cape, KwaZulu-Natal, Free State, Mpumalanga,
       North West, Northern Cape portals
  2. Institutions (SOEs, Universities, Research Councils) & Private Companies
     using the exact same two-phase method:
       Phase 1: Traverse department/category listings and pagination pages,
                capturing and deduplicating every unique posting URL.
       Phase 2: Visit each unique posting detail page with polite per-domain
                rate limiting (robots.txt check, min delay + jitter, Retry-After
                backoff) and extract structured data:
                job_title, location, province, required_qualifications,
                duties, closing_date, department_or_company, salary, ref_no, url.

Pure Python 3.11 standard library implementation (no third-party packages required).
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import html as html_lib
import ipaddress
import json
import logging
import random
import re
import socket
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from dataclasses import asdict, dataclass, field
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple


DEFAULT_USER_AGENT = (
    "SpanaSAJobCrawler/1.0 (+https://spana.co.za; polite-research-indexer)"
)

SA_PROVINCE_NAMES = (
    "Limpopo",
    "Eastern Cape",
    "Gauteng",
    "Western Cape",
    "KwaZulu-Natal",
    "Free State",
    "Mpumalanga",
    "North West",
    "Northern Cape",
)

SA_CITY_TO_PROVINCE: Dict[str, str] = {
    "polokwane": "Limpopo",
    "thohoyandou": "Limpopo",
    "tzaneen": "Limpopo",
    "mokopane": "Limpopo",
    "lephalale": "Limpopo",
    "makhado": "Limpopo",
    "giyani": "Limpopo",
    "phokwane": "Limpopo",
    "sekhukhune": "Limpopo",
    "bhisho": "Eastern Cape",
    "bisho": "Eastern Cape",
    "gqeberha": "Eastern Cape",
    "port elizabeth": "Eastern Cape",
    "east london": "Eastern Cape",
    "mthatha": "Eastern Cape",
    "makhanda": "Eastern Cape",
    "uitenhage": "Eastern Cape",
    "queenstown": "Eastern Cape",
    "komani": "Eastern Cape",
    "johannesburg": "Gauteng",
    "pretoria": "Gauteng",
    "tshwane": "Gauteng",
    "centurion": "Gauteng",
    "midrand": "Gauteng",
    "sandton": "Gauteng",
    "soweto": "Gauteng",
    "ekurhuleni": "Gauteng",
    "kempton park": "Gauteng",
    "cape town": "Western Cape",
    "stellenbosch": "Western Cape",
    "george": "Western Cape",
    "paarl": "Western Cape",
    "worcester": "Western Cape",
    "bellville": "Western Cape",
    "durban": "KwaZulu-Natal",
    "pietermaritzburg": "KwaZulu-Natal",
    "richards bay": "KwaZulu-Natal",
    "newcastle": "KwaZulu-Natal",
    "bloemfontein": "Free State",
    "welkom": "Free State",
    "mbombela": "Mpumalanga",
    "nelspruit": "Mpumalanga",
    "emalahleni": "Mpumalanga",
    "witbank": "Mpumalanga",
    "mahikeng": "North West",
    "rustenburg": "North West",
    "klerksdorp": "North West",
    "kimberley": "Northern Cape",
    "upington": "Northern Cape",
}

TRACKING_QUERY_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "fbclid",
    "gclid",
    "mc_cid",
    "mc_eid",
    "ref",
}

MONTH_MAP = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}


@dataclass(frozen=True)
class PortalTarget:
    portal_id: str
    name: str
    sector: str  # "public_sector" | "institution" | "company"
    base_url: str
    entry_urls: Tuple[str, ...]
    allowed_hosts: Tuple[str, ...]
    department_patterns: Tuple[str, ...] = (
        r"department",
        r"dept",
        r"circular",
        r"category",
        r"ministry",
        r"province",
        r"division",
        r"faculty",
        r"business-unit",
    )
    pagination_patterns: Tuple[str, ...] = (
        r"[?&](?:page|p|pg|paged|start|offset)=\d+",
        r"/page/\d+",
    )
    posting_patterns: Tuple[str, ...] = (
        r"/vacancy(?:/|\b)",
        r"/vacancies/[^/?#]+",
        r"/job(?:s)?/(?:view|detail|\d+|[^/?#]{5,})",
        r"/post(?:ing)?s?/",
        r"[?&](?:job_?id|vacancy_?id|posting_?id|post_?id|requisition_?id|id)=[a-z0-9_-]{2,}",
        r"/careers/[^/?#]{4,}/[^/?#]{4,}",
        r"/o/[^/?#]+",
    )
    default_province: str = "South Africa"
    default_org: str = ""
    min_delay_seconds: float = 1.8
    max_jitter_seconds: float = 0.9


DEFAULT_PORTAL_TARGETS: Tuple[PortalTarget, ...] = (
    # --- Central & Provincial Public Sector Portals ---
    PortalTarget(
        portal_id="dpsa",
        name="DPSA Public Service Vacancy Circular Hub",
        sector="public_sector",
        base_url="https://www.dpsa.gov.za",
        entry_urls=(
            "https://www.dpsa.gov.za/vacancy-circular/",
            "https://www.dpsa.gov.za/newsroom/psvc/",
        ),
        allowed_hosts=("www.dpsa.gov.za", "dpsa.gov.za"),
        posting_patterns=(
            r"/vacancy-circular/[^/?#]+/.+",
            r"/vacancy[^/?#]*/\d+",
            r"circular[-_ ]?\d+.*\.(?:pdf|html?)$",
            r"[?&](?:circular|vacancy_?id|post_?id|id)=[a-z0-9_-]+",
        ),
        default_province="National",
        default_org="Department of Public Service and Administration",
    ),
    PortalTarget(
        portal_id="limpopo",
        name="Limpopo Provincial Government e-Recruitment",
        sector="public_sector",
        base_url="https://erecruitment.limpopo.gov.za",
        entry_urls=(
            "https://erecruitment.limpopo.gov.za/",
            "https://erecruitment.limpopo.gov.za/vacancies",
        ),
        allowed_hosts=("erecruitment.limpopo.gov.za", "www.limpopo.gov.za"),
        default_province="Limpopo",
        default_org="Limpopo Provincial Government",
    ),
    PortalTarget(
        portal_id="eastern_cape",
        name="Eastern Cape Provincial e-Recruitment",
        sector="public_sector",
        base_url="https://erecruitment.ecotp.gov.za",
        entry_urls=(
            "https://erecruitment.ecotp.gov.za/",
            "https://erecruitment.ecotp.gov.za/vacancies",
        ),
        allowed_hosts=("erecruitment.ecotp.gov.za", "www.ecprov.gov.za"),
        default_province="Eastern Cape",
        default_org="Eastern Cape Provincial Government",
    ),
    PortalTarget(
        portal_id="gauteng",
        name="Gauteng Provincial Government Jobs Portal",
        sector="public_sector",
        base_url="https://jobs.gauteng.gov.za",
        entry_urls=(
            "https://jobs.gauteng.gov.za/",
            "https://jobs.gauteng.gov.za/Public/Default.aspx",
        ),
        allowed_hosts=("jobs.gauteng.gov.za",),
        default_province="Gauteng",
        default_org="Gauteng Provincial Government",
    ),
    PortalTarget(
        portal_id="western_cape",
        name="Western Cape Government e-Recruitment",
        sector="public_sector",
        base_url="https://westerncapegov.erecruit.co",
        entry_urls=("https://westerncapegov.erecruit.co/candidateapp/Jobs/Browse",),
        allowed_hosts=("westerncapegov.erecruit.co",),
        default_province="Western Cape",
        default_org="Western Cape Government",
    ),
    PortalTarget(
        portal_id="kwazulu_natal",
        name="KwaZulu-Natal Provincial e-Recruitment",
        sector="public_sector",
        base_url="https://www.kznonline.gov.za",
        entry_urls=("https://www.kznonline.gov.za/index.php/vacancies",),
        allowed_hosts=("www.kznonline.gov.za", "kznonline.gov.za"),
        default_province="KwaZulu-Natal",
        default_org="KwaZulu-Natal Provincial Government",
    ),
    PortalTarget(
        portal_id="free_state",
        name="Free State Provincial Vacancies",
        sector="public_sector",
        base_url="https://erecruitment.fs.gov.za",
        entry_urls=("https://erecruitment.fs.gov.za/",),
        allowed_hosts=("erecruitment.fs.gov.za", "www.freestateonline.fs.gov.za"),
        default_province="Free State",
        default_org="Free State Provincial Government",
    ),
    PortalTarget(
        portal_id="mpumalanga",
        name="Mpumalanga Provincial Vacancies",
        sector="public_sector",
        base_url="https://erecruitment.mp.gov.za",
        entry_urls=("https://erecruitment.mp.gov.za/",),
        allowed_hosts=("erecruitment.mp.gov.za", "www.mpumalanga.gov.za"),
        default_province="Mpumalanga",
        default_org="Mpumalanga Provincial Government",
    ),
    PortalTarget(
        portal_id="north_west",
        name="North West Provincial e-Recruitment",
        sector="public_sector",
        base_url="https://erecruitment.nwpg.gov.za",
        entry_urls=("https://erecruitment.nwpg.gov.za/",),
        allowed_hosts=("erecruitment.nwpg.gov.za", "www.nwpg.gov.za"),
        default_province="North West",
        default_org="North West Provincial Government",
    ),
    PortalTarget(
        portal_id="northern_cape",
        name="Northern Cape Provincial Vacancies",
        sector="public_sector",
        base_url="https://erecruitment.ncpg.gov.za",
        entry_urls=("https://erecruitment.ncpg.gov.za/",),
        allowed_hosts=("erecruitment.ncpg.gov.za", "www.northern-cape.gov.za"),
        default_province="Northern Cape",
        default_org="Northern Cape Provincial Government",
    ),
    # --- State-Owned Institutions, Research Councils & Universities ---
    PortalTarget(
        portal_id="transnet",
        name="Transnet SOC Ltd Careers Portal",
        sector="institution",
        base_url="https://www.transnet.net",
        entry_urls=("https://www.transnet.net/Careers/Pages/Vacancies.aspx",),
        allowed_hosts=("www.transnet.net", "jobs.transnet.net"),
        default_province="South Africa",
        default_org="Transnet SOC Ltd",
    ),
    PortalTarget(
        portal_id="eskom",
        name="Eskom Recruitment Portal",
        sector="institution",
        base_url="https://secapps.eskom.co.za",
        entry_urls=("https://secapps.eskom.co.za/sites/Recruitment/Pages/default.aspx",),
        allowed_hosts=("secapps.eskom.co.za", "www.eskom.co.za"),
        default_province="South Africa",
        default_org="Eskom Holdings SOC Ltd",
    ),
    PortalTarget(
        portal_id="csir",
        name="CSIR Careers Hub",
        sector="institution",
        base_url="https://www.csir.co.za",
        entry_urls=("https://www.csir.co.za/careers",),
        allowed_hosts=("www.csir.co.za", "csir.co.za"),
        default_province="Gauteng",
        default_org="Council for Scientific and Industrial Research (CSIR)",
    ),
    PortalTarget(
        portal_id="uct",
        name="University of Cape Town Vacancies",
        sector="institution",
        base_url="https://uct.ac.za",
        entry_urls=("https://uct.ac.za/jobs-uct/current-vacancies",),
        allowed_hosts=("uct.ac.za", "www.uct.ac.za", "jobs.uct.ac.za"),
        default_province="Western Cape",
        default_org="University of Cape Town",
    ),
    # --- Private South African Companies (Same Traversal Method) ---
    PortalTarget(
        portal_id="shoprite",
        name="Shoprite Holdings Careers",
        sector="company",
        base_url="https://www.shopriteholdings.co.za",
        entry_urls=("https://www.shopriteholdings.co.za/careers.html",),
        allowed_hosts=("www.shopriteholdings.co.za", "careers.shoprite.co.za"),
        default_province="South Africa",
        default_org="Shoprite Holdings",
    ),
    PortalTarget(
        portal_id="capitec",
        name="Capitec Bank Careers",
        sector="company",
        base_url="https://www.capitecbank.co.za",
        entry_urls=("https://www.capitecbank.co.za/about-us/careers/",),
        allowed_hosts=("www.capitecbank.co.za", "careers.capitecbank.co.za"),
        default_province="Western Cape",
        default_org="Capitec Bank",
    ),
    PortalTarget(
        portal_id="clicks",
        name="Clicks Group Careers",
        sector="company",
        base_url="https://www.clicksgroup.co.za",
        entry_urls=("https://www.clicksgroup.co.za/careers/",),
        allowed_hosts=("www.clicksgroup.co.za", "careers.clicksgroup.co.za"),
        default_province="South Africa",
        default_org="Clicks Group",
    ),
    PortalTarget(
        portal_id="picknpay",
        name="Pick n Pay Careers Portal",
        sector="company",
        base_url="https://www.pnp.co.za",
        entry_urls=("https://www.pnp.co.za/careers",),
        allowed_hosts=("www.pnp.co.za", "careers.pnp.co.za"),
        default_province="South Africa",
        default_org="Pick n Pay",
    ),
)


@dataclass
class ScrapedVacancyRecord:
    job_title: str
    department_or_company: str
    portal_id: str
    portal_name: str
    sector: str
    location: str
    province: str
    required_qualifications: List[str] = field(default_factory=list)
    duties: List[str] = field(default_factory=list)
    closing_date: str = ""
    closing_date_raw: str = ""
    salary: str = ""
    reference_number: str = ""
    posting_url: str = ""
    discovered_from_url: str = ""
    scraped_at: str = ""

    def canonical_hash(self) -> str:
        raw = f"{self.posting_url.lower()}|{self.job_title.lower()}|{self.department_or_company.lower()}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


@dataclass
class PortalCrawlSummary:
    portal_id: str
    portal_name: str
    sector: str
    listing_pages_visited: int = 0
    unique_posting_urls_found: int = 0
    postings_extracted: int = 0
    errors: List[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# SSRF Protection & Canonical URL Helpers
# ---------------------------------------------------------------------------


def is_public_http_url(raw_url: str, *, allow_private_for_test: bool = False) -> bool:
    """Reject non-HTTP(S) schemes and private/loopback/link-local hosts."""
    try:
        parsed = urllib.parse.urlparse(raw_url.strip())
    except Exception:
        return False

    if parsed.scheme not in ("http", "https"):
        return False

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        return False

    if allow_private_for_test:
        return True

    if hostname in {"localhost", "127.0.0.1", "::1"} or hostname.endswith((".local", ".internal")):
        return False

    try:
        ip_obj = ipaddress.ip_address(hostname)
        return not (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
        )
    except ValueError:
        pass

    try:
        infos = socket.getaddrinfo(hostname, None)
        for info in infos:
            addr_str = info[4][0]
            ip_obj = ipaddress.ip_address(addr_str)
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_multicast
                or ip_obj.is_reserved
            ):
                return False
    except OSError:
        # DNS failures will fail cleanly during fetch anyway
        return True

    return True


def canonicalize_url(raw_url: str, base_url: str) -> Optional[str]:
    if not raw_url:
        return None
    cleaned = raw_url.strip()
    if not cleaned or cleaned.startswith(("#", "mailto:", "tel:", "javascript:")):
        return None
    try:
        joined = urllib.parse.urljoin(base_url, cleaned)
        parsed = urllib.parse.urlsplit(joined)
    except Exception:
        return None

    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None

    query_pairs = urllib.parse.parse_qsl(parsed.query, keep_blank_values=False)
    filtered_query = [
        (k, v) for k, v in query_pairs if k.lower() not in TRACKING_QUERY_PARAMS
    ]
    filtered_query.sort(key=lambda kv: kv[0].lower())
    normalized_path = re.sub(r"/{2,}", "/", parsed.path or "/")
    if len(normalized_path) > 1 and normalized_path.endswith("/"):
        normalized_path = normalized_path[:-1]

    return urllib.parse.urlunsplit(
        (
            parsed.scheme.lower(),
            parsed.netloc.lower(),
            normalized_path,
            urllib.parse.urlencode(filtered_query),
            "",
        )
    )


# ---------------------------------------------------------------------------
# Polite Per-Domain Rate Limiter + robots.txt Checker
# ---------------------------------------------------------------------------


class PoliteRateLimiter:
    """Enforces robots.txt rules, per-domain minimum delay + jitter, and 429/503 backoff."""

    def __init__(
        self,
        *,
        default_min_delay: float = 1.8,
        max_jitter: float = 0.8,
        user_agent: str = DEFAULT_USER_AGENT,
        timeout_seconds: float = 12.0,
        respect_robots: bool = True,
        allow_private_for_test: bool = False,
    ) -> None:
        self.default_min_delay = max(0.05, default_min_delay)
        self.max_jitter = max(0.0, max_jitter)
        self.user_agent = user_agent
        self.timeout_seconds = timeout_seconds
        self.respect_robots = respect_robots
        self.allow_private_for_test = allow_private_for_test
        self._lock = threading.Lock()
        self._last_request_at: Dict[str, float] = {}
        self._robots_cache: Dict[str, Optional[urllib.robotparser.RobotFileParser]] = {}

    def _get_robots(self, url: str) -> Optional[urllib.robotparser.RobotFileParser]:
        parsed = urllib.parse.urlsplit(url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        with self._lock:
            if origin in self._robots_cache:
                return self._robots_cache[origin]

        robots_url = f"{origin}/robots.txt"
        rp = urllib.robotparser.RobotFileParser()
        rp.set_url(robots_url)
        try:
            req = urllib.request.Request(
                robots_url,
                headers={"User-Agent": self.user_agent},
            )
            with urllib.request.urlopen(req, timeout=min(5.0, self.timeout_seconds)) as resp:
                raw = resp.read(128 * 1024).decode("utf-8", errors="replace")
                rp.parse(raw.splitlines())
        except Exception:
            rp = None

        with self._lock:
            self._robots_cache[origin] = rp
        return rp

    def is_allowed(self, url: str) -> bool:
        if not is_public_http_url(url, allow_private_for_test=self.allow_private_for_test):
            return False
        if not self.respect_robots:
            return True
        rp = self._get_robots(url)
        if rp is None:
            return True
        try:
            return rp.can_fetch(self.user_agent, url)
        except Exception:
            return True

    def _effective_delay(self, url: str, min_delay_override: Optional[float]) -> float:
        base = min_delay_override if min_delay_override is not None else self.default_min_delay
        rp = self._get_robots(url) if self.respect_robots else None
        if rp is not None:
            try:
                crawl_delay = rp.crawl_delay(self.user_agent)
                if crawl_delay is not None:
                    base = max(base, float(crawl_delay))
            except Exception:
                pass
        return base + random.uniform(0.0, self.max_jitter)

    def wait_for_domain_slot(self, url: str, min_delay_override: Optional[float] = None) -> None:
        host = (urllib.parse.urlsplit(url).hostname or "").lower()
        target_delay = self._effective_delay(url, min_delay_override)
        with self._lock:
            now = time.monotonic()
            last = self._last_request_at.get(host)
            sleep_for = (last + target_delay - now) if last is not None else 0.0
            if sleep_for > 0:
                time.sleep(sleep_for)
            self._last_request_at[host] = time.monotonic()

    def fetch(
        self,
        url: str,
        *,
        min_delay_override: Optional[float] = None,
        max_retries: int = 2,
    ) -> Tuple[int, str, str, str]:
        """Returns (status_code, final_url, content_type, body_text)."""
        if not self.is_allowed(url):
            raise PermissionError(f"Blocked by SSRF policy or robots.txt: {url}")

        attempt = 0
        while True:
            self.wait_for_domain_slot(url, min_delay_override=min_delay_override)
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": self.user_agent,
                    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
                    "Accept-Language": "en-ZA,en;q=0.9",
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                    status = getattr(resp, "status", 200)
                    final_url = resp.geturl() or url
                    content_type = (resp.headers.get("Content-Type") or "").lower()
                    raw_bytes = resp.read(2 * 1024 * 1024)
                    text = raw_bytes.decode("utf-8", errors="replace")
                    return status, final_url, content_type, text
            except urllib.error.HTTPError as err:
                status = err.code
                if status in (429, 503) and attempt < max_retries:
                    retry_after_raw = err.headers.get("Retry-After", "") if err.headers else ""
                    try:
                        backoff = float(retry_after_raw)
                    except ValueError:
                        backoff = (2.0 ** attempt) * 2.0
                    time.sleep(min(backoff, 15.0))
                    attempt += 1
                    continue
                raise


# ---------------------------------------------------------------------------
# HTML Parsing & Structured Data Extraction
# ---------------------------------------------------------------------------


class _LinkAndTextHTMLParser(HTMLParser):
    """Extracts anchors, title, headings, JSON-LD blocks, list items, and readable text."""

    SKIP_TAGS = {"script", "style", "noscript", "svg"}
    BLOCK_TAGS = {
        "p",
        "div",
        "section",
        "article",
        "li",
        "tr",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "br",
        "dt",
        "dd",
        "td",
        "th",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: List[Tuple[str, str, Dict[str, str]]] = []
        self.title: str = ""
        self.h1_list: List[str] = []
        self.json_ld_blocks: List[str] = []
        self.lines: List[str] = []

        self._skip_depth = 0
        self._in_json_ld = False
        self._json_ld_buf: List[str] = []
        self._in_title = False
        self._title_buf: List[str] = []
        self._in_h1 = False
        self._h1_buf: List[str] = []
        self._in_anchor = False
        self._anchor_href = ""
        self._anchor_attrs: Dict[str, str] = {}
        self._anchor_buf: List[str] = []
        self._line_buf: List[str] = []

    def _flush_line(self) -> None:
        text = re.sub(r"\s+", " ", "".join(self._line_buf)).strip()
        if text:
            self.lines.append(text)
        self._line_buf = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if t == "script":
            if "ld+json" in attr_map.get("type", "").lower():
                self._in_json_ld = True
                self._json_ld_buf = []
            self._skip_depth += 1
            return

        if t in self.SKIP_TAGS:
            self._skip_depth += 1
            return

        if self._skip_depth > 0:
            return

        if t in self.BLOCK_TAGS:
            self._flush_line()
        if t == "title":
            self._in_title = True
            self._title_buf = []
        elif t == "h1":
            self._in_h1 = True
            self._h1_buf = []
        elif t == "a" and attr_map.get("href"):
            self._in_anchor = True
            self._anchor_href = attr_map["href"]
            self._anchor_attrs = attr_map
            self._anchor_buf = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "script" and self._in_json_ld:
            self._in_json_ld = False
            raw_json = "".join(self._json_ld_buf).strip()
            if raw_json:
                self.json_ld_blocks.append(raw_json)
            self._json_ld_buf = []

        if t in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
            return

        if self._skip_depth > 0:
            return

        if t == "title":
            self._in_title = False
            self.title = re.sub(r"\s+", " ", "".join(self._title_buf)).strip()
        elif t == "h1":
            self._in_h1 = False
            h1_text = re.sub(r"\s+", " ", "".join(self._h1_buf)).strip()
            if h1_text:
                self.h1_list.append(h1_text)
        elif t == "a" and self._in_anchor:
            self._in_anchor = False
            link_text = re.sub(r"\s+", " ", "".join(self._anchor_buf)).strip()
            self.links.append((self._anchor_href, link_text, self._anchor_attrs))
            self._anchor_href = ""
            self._anchor_attrs = {}
            self._anchor_buf = []

        if t in self.BLOCK_TAGS:
            self._flush_line()

    def handle_data(self, data: str) -> None:
        if self._in_json_ld:
            self._json_ld_buf.append(data)
            return
        if self._skip_depth > 0:
            return
        if self._in_title:
            self._title_buf.append(data)
        if self._in_h1:
            self._h1_buf.append(data)
        if self._in_anchor:
            self._anchor_buf.append(data)
        self._line_buf.append(data)

    def close(self) -> None:
        super().close()
        self._flush_line()


def parse_html_document(html_text: str) -> _LinkAndTextHTMLParser:
    parser = _LinkAndTextHTMLParser()
    parser.feed(html_text)
    parser.close()
    return parser


def strip_html_plain(raw: str) -> str:
    if not raw:
        return ""
    no_tags = re.sub(r"<[^>]+>", " ", raw)
    unescaped = html_lib.unescape(no_tags)
    return re.sub(r"\s+", " ", unescaped).strip()


def normalize_sa_date(raw_value: str) -> str:
    text = (raw_value or "").strip()
    if not text:
        return ""
    iso_m = re.search(r"\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b", text)
    if iso_m:
        y, m, d = int(iso_m.group(1)), int(iso_m.group(2)), int(iso_m.group(3))
        if 1 <= m <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{m:02d}-{d:02d}"

    dmy_m = re.search(r"\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b", text)
    if dmy_m:
        d, m, y = int(dmy_m.group(1)), int(dmy_m.group(2)), int(dmy_m.group(3))
        if 1 <= m <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{m:02d}-{d:02d}"

    named_m = re.search(
        r"\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b", text, flags=re.IGNORECASE
    )
    if named_m:
        d = int(named_m.group(1))
        month_key = named_m.group(2).lower()
        y = int(named_m.group(3))
        m = MONTH_MAP.get(month_key)
        if m and 1 <= d <= 31:
            return f"{y:04d}-{m:02d}-{d:02d}"

    return ""


def infer_province(location_text: str, full_text: str, default_province: str) -> str:
    combined = f"{location_text} {full_text}".lower()
    for prov in SA_PROVINCE_NAMES:
        if prov.lower() in combined:
            return prov
    for city, prov in SA_CITY_TO_PROVINCE.items():
        if re.search(rf"\b{re.escape(city)}\b", combined):
            return prov
    return default_province or "South Africa"


def _extract_json_ld_job_posting(json_ld_blocks: Sequence[str]) -> Optional[dict]:
    for block in json_ld_blocks:
        try:
            payload = json.loads(block)
        except Exception:
            continue
        candidates = payload if isinstance(payload, list) else [payload]
        for obj in list(candidates):
            if isinstance(obj, dict) and "@graph" in obj and isinstance(obj["@graph"], list):
                candidates.extend(obj["@graph"])
        for obj in candidates:
            if not isinstance(obj, dict):
                continue
            typ = obj.get("@type", "")
            if (isinstance(typ, str) and typ.lower() == "jobposting") or (
                isinstance(typ, list) and any(str(t).lower() == "jobposting" for t in typ)
            ):
                return obj
    return None


def _extract_bullet_or_section_items(
    lines: Sequence[str],
    header_regex: re.Pattern[str],
    stop_regex: re.Pattern[str],
) -> List[str]:
    results: List[str] = []
    capturing = False
    for line in lines:
        clean = line.strip()
        if not clean:
            continue
        if header_regex.match(clean):
            capturing = True
            remainder = header_regex.sub("", clean).strip(" :-–•")
            if len(remainder) >= 6:
                results.append(remainder)
            continue
        if capturing:
            if stop_regex.match(clean):
                break
            item = re.sub(r"^[\-\*•\u2022\d\.\)\s]+", "", clean).strip()
            if len(item) >= 4:
                results.append(item)
            if len(results) >= 15:
                break
    return results


def extract_structured_posting(
    *,
    html_text: str,
    posting_url: str,
    discovered_from_url: str,
    portal: PortalTarget,
) -> ScrapedVacancyRecord:
    parsed = parse_html_document(html_text)
    lines = parsed.lines
    full_text = "\n".join(lines)

    json_ld = _extract_json_ld_job_posting(parsed.json_ld_blocks)

    def match_inline_label(pattern: str) -> str:
        m = re.search(pattern, full_text, flags=re.IGNORECASE | re.MULTILINE)
        return m.group(1).strip() if m else ""

    # 1. Job title
    job_title = ""
    if json_ld and json_ld.get("title"):
        job_title = strip_html_plain(str(json_ld["title"]))
    if not job_title:
        job_title = match_inline_label(
            r"^(?:post|job\s*title|position|role)\s*[:\-]\s*(.+)$"
        )
    if not job_title and parsed.h1_list:
        job_title = parsed.h1_list[0]
    if not job_title:
        job_title = parsed.title.split("|")[0].split(" - ")[0].strip()

    # 2. Department / Company
    department_or_company = ""
    if json_ld:
        org = json_ld.get("hiringOrganization")
        if isinstance(org, dict) and org.get("name"):
            department_or_company = strip_html_plain(str(org["name"]))
    if not department_or_company:
        department_or_company = match_inline_label(
            r"^(?:department|ministry|institution|employer|company|organisation|organization)\s*[:\-]\s*(.+)$"
        )
    if not department_or_company:
        department_or_company = portal.default_org or portal.name

    # 3. Location / Centre & Province
    location = ""
    if json_ld:
        jl = json_ld.get("jobLocation")
        if isinstance(jl, list) and jl:
            jl = jl[0]
        if isinstance(jl, dict):
            addr = jl.get("address") or {}
            if isinstance(addr, dict):
                parts = [
                    str(addr.get("addressLocality") or "").strip(),
                    str(addr.get("addressRegion") or "").strip(),
                ]
                location = ", ".join([p for p in parts if p])
    if not location:
        location = match_inline_label(
            r"^(?:centre|center|location|work\s*station|duty\s*station|office)\s*[:\-]\s*(.+)$"
        )
    if not location:
        location = portal.default_province or "South Africa"

    province = infer_province(location, full_text, portal.default_province)

    # 4. Closing Date
    closing_raw = ""
    if json_ld and json_ld.get("validThrough"):
        closing_raw = str(json_ld["validThrough"]).strip()
    if not closing_raw:
        closing_raw = match_inline_label(
            r"^(?:closing\s*date|application\s*deadline|close\s*date|closing)\s*[:\-]\s*(.+)$"
        )
    closing_iso = normalize_sa_date(closing_raw)

    # 5. Salary & Reference
    salary = match_inline_label(
        r"^(?:salary|remuneration|stipend|package)\s*[:\-]\s*(.+)$"
    )
    if not salary and json_ld and isinstance(json_ld.get("baseSalary"), dict):
        val = json_ld["baseSalary"].get("value")
        if isinstance(val, dict) and (val.get("minValue") or val.get("value")):
            salary = str(val.get("value") or f"R{val.get('minValue')} - R{val.get('maxValue', '')}")
    ref_no = match_inline_label(
        r"^(?:ref(?:erence)?\s*(?:no|number|#)?|circular\s*ref)\s*[:\-]\s*(.+)$"
    )

    # 6. Qualifications & Duties
    stop_pat = re.compile(
        r"^(?:duties|responsibilities|key\s*performance|requirements|minimum\s*requirements|"
        r"qualifications|enquiries|closing\s*date|applications?|note|how\s*to\s*apply|"
        r"salary|centre|location|ref(?:erence)?)\b",
        flags=re.IGNORECASE,
    )
    qual_header = re.compile(
        r"^(?:minimum\s*requirements|required\s*qualifications|qualifications|requirements|"
        r"education\s*(?:&|and)?\s*experience|eligibility)\b",
        flags=re.IGNORECASE,
    )
    duties_header = re.compile(
        r"^(?:duties|key\s*duties|key\s*performance\s*areas|kpas?|responsibilities|"
        r"main\s*responsibilities|role\s*purpose)\b",
        flags=re.IGNORECASE,
    )

    qualifications = _extract_bullet_or_section_items(lines, qual_header, stop_pat)
    duties = _extract_bullet_or_section_items(lines, duties_header, stop_pat)

    if not qualifications and json_ld:
        for key in ("qualifications", "educationRequirements", "experienceRequirements"):
            val = json_ld.get(key)
            if isinstance(val, str) and val.strip():
                qualifications.append(strip_html_plain(val))
            elif isinstance(val, dict) and val.get("credentialCategory"):
                qualifications.append(strip_html_plain(str(val["credentialCategory"])))

    if not duties and json_ld and json_ld.get("responsibilities"):
        resp_val = json_ld["responsibilities"]
        if isinstance(resp_val, str):
            duties = [
                s.strip()
                for s in re.split(r"[;\n]+", strip_html_plain(resp_val))
                if len(s.strip()) >= 5
            ][:12]

    return ScrapedVacancyRecord(
        job_title=job_title or "Untitled Public / Corporate Posting",
        department_or_company=department_or_company,
        portal_id=portal.portal_id,
        portal_name=portal.name,
        sector=portal.sector,
        location=location,
        province=province,
        required_qualifications=qualifications,
        duties=duties,
        closing_date=closing_iso,
        closing_date_raw=closing_raw,
        salary=salary,
        reference_number=ref_no,
        posting_url=posting_url,
        discovered_from_url=discovered_from_url,
        scraped_at=dt.datetime.now(dt.timezone.utc).isoformat(),
    )


# ---------------------------------------------------------------------------
# Two-Phase Crawler Engine (Department + Pagination -> Unique URL -> Detail)
# ---------------------------------------------------------------------------


def _matches_any(text: str, patterns: Sequence[str]) -> bool:
    return any(re.search(pat, text, flags=re.IGNORECASE) for pat in patterns)


def _same_portal_host(url: str, portal: PortalTarget) -> bool:
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    allowed = {h.lower() for h in portal.allowed_hosts}
    return host in allowed or any(host.endswith(f".{h}") for h in allowed)


def crawl_portal(
    portal: PortalTarget,
    limiter: PoliteRateLimiter,
    *,
    max_listing_pages: int = 12,
    max_postings: int = 40,
    logger: Optional[logging.Logger] = None,
) -> Tuple[PortalCrawlSummary, List[ScrapedVacancyRecord]]:
    log = logger or logging.getLogger("sa_portal_scraper")
    summary = PortalCrawlSummary(
        portal_id=portal.portal_id,
        portal_name=portal.name,
        sector=portal.sector,
    )

    visited_listings: Set[str] = set()
    listing_queue: List[str] = []
    for entry in portal.entry_urls:
        c = canonicalize_url(entry, portal.base_url)
        if c and c not in listing_queue:
            listing_queue.append(c)

    # Map canonical posting_url -> first listing page where it was discovered
    discovered_postings: Dict[str, str] = {}

    # Phase 1: Traverse department listings and pagination links to gather unique posting URLs
    while listing_queue and len(visited_listings) < max_listing_pages:
        list_url = listing_queue.pop(0)
        if list_url in visited_listings:
            continue
        visited_listings.add(list_url)
        summary.listing_pages_visited += 1

        try:
            _status, final_url, content_type, body = limiter.fetch(
                list_url, min_delay_override=portal.min_delay_seconds
            )
        except Exception as err:
            msg = f"Listing fetch failed ({list_url}): {err}"
            summary.errors.append(msg)
            log.warning("[%s] %s", portal.portal_id, msg)
            continue

        if "html" not in content_type and "<html" not in body.lower() and "<a " not in body.lower():
            continue

        parsed = parse_html_document(body)
        for raw_href, link_text, attrs in parsed.links:
            cand = canonicalize_url(raw_href, final_url)
            if not cand:
                continue
            if not _same_portal_host(cand, portal):
                continue

            rel_attr = attrs.get("rel", "").lower()
            cls_attr = attrs.get("class", "").lower()
            path_q = urllib.parse.urlsplit(cand).path + (
                f"?{urllib.parse.urlsplit(cand).query}"
                if urllib.parse.urlsplit(cand).query
                else ""
            )

            is_posting = _matches_any(path_q, portal.posting_patterns)
            if is_posting:
                if cand not in discovered_postings and len(discovered_postings) < max_postings * 3:
                    discovered_postings[cand] = list_url
                continue

            is_pagination = (
                "next" in rel_attr
                or "page" in cls_attr
                or _matches_any(path_q, portal.pagination_patterns)
                or re.fullmatch(r"(?:next|next page|\d+|>>|>)", link_text.strip(), flags=re.IGNORECASE)
                is not None
            )
            is_department = _matches_any(path_q, portal.department_patterns) or bool(
                re.search(r"department|circular|vacancies|province|faculty", link_text, flags=re.IGNORECASE)
            )

            if (is_pagination or is_department) and cand not in visited_listings and cand not in listing_queue:
                listing_queue.append(cand)

    unique_posting_urls = list(discovered_postings.items())[:max_postings]
    summary.unique_posting_urls_found = len(discovered_postings)

    # Phase 2: Visit each unique posting detail URL politely to extract structured fields
    records: List[ScrapedVacancyRecord] = []
    for posting_url, source_list_url in unique_posting_urls:
        try:
            _status, final_url, content_type, body = limiter.fetch(
                posting_url, min_delay_override=portal.min_delay_seconds
            )
        except Exception as err:
            msg = f"Detail fetch failed ({posting_url}): {err}"
            summary.errors.append(msg)
            log.warning("[%s] %s", portal.portal_id, msg)
            continue

        if posting_url.lower().endswith(".pdf") or "application/pdf" in content_type:
            records.append(
                ScrapedVacancyRecord(
                    job_title=f"Official Vacancy Circular ({Path(urllib.parse.urlsplit(final_url).path).name})",
                    department_or_company=portal.default_org or portal.name,
                    portal_id=portal.portal_id,
                    portal_name=portal.name,
                    sector=portal.sector,
                    location=portal.default_province or "South Africa",
                    province=portal.default_province or "South Africa",
                    required_qualifications=["See official PDF circular for minimum requirements."],
                    duties=["See official PDF circular for key performance areas and duties."],
                    posting_url=final_url,
                    discovered_from_url=source_list_url,
                    scraped_at=dt.datetime.now(dt.timezone.utc).isoformat(),
                )
            )
            continue

        record = extract_structured_posting(
            html_text=body,
            posting_url=final_url,
            discovered_from_url=source_list_url,
            portal=portal,
        )
        records.append(record)

    summary.postings_extracted = len(records)
    return summary, records


# ---------------------------------------------------------------------------
# Persistence Writers (JSON, CSV, SQLite with canonical deduplication)
# ---------------------------------------------------------------------------


def save_outputs(
    records: Sequence[ScrapedVacancyRecord],
    summaries: Sequence[PortalCrawlSummary],
    output_dir: Path,
) -> Dict[str, str]:
    output_dir.mkdir(parents=True, exist_ok=True)
    json_path = output_dir / "sa_vacancies.json"
    csv_path = output_dir / "sa_vacancies.csv"
    db_path = output_dir / "sa_scraped_vacancies.db"

    deduped_by_url: Dict[str, ScrapedVacancyRecord] = {}
    for rec in records:
        key = rec.posting_url.lower()
        if key not in deduped_by_url:
            deduped_by_url[key] = rec
    unique_records = list(deduped_by_url.values())

    json_payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "total_records": len(unique_records),
        "portals": [asdict(s) for s in summaries],
        "vacancies": [asdict(r) for r in unique_records],
    }
    json_path.write_text(json.dumps(json_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    fieldnames = [
        "job_title",
        "department_or_company",
        "portal_id",
        "portal_name",
        "sector",
        "location",
        "province",
        "required_qualifications",
        "duties",
        "closing_date",
        "closing_date_raw",
        "salary",
        "reference_number",
        "posting_url",
        "discovered_from_url",
        "scraped_at",
    ]
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in unique_records:
            row = asdict(r)
            row["required_qualifications"] = " | ".join(r.required_qualifications)
            row["duties"] = " | ".join(r.duties)
            writer.writerow(row)

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS vacancies (
              canonical_hash TEXT PRIMARY KEY,
              posting_url TEXT UNIQUE NOT NULL,
              job_title TEXT NOT NULL,
              department_or_company TEXT NOT NULL,
              portal_id TEXT NOT NULL,
              portal_name TEXT NOT NULL,
              sector TEXT NOT NULL,
              location TEXT,
              province TEXT,
              required_qualifications_json TEXT,
              duties_json TEXT,
              closing_date TEXT,
              closing_date_raw TEXT,
              salary TEXT,
              reference_number TEXT,
              discovered_from_url TEXT,
              scraped_at TEXT NOT NULL
            )
            """
        )
        for r in unique_records:
            conn.execute(
                """
                INSERT INTO vacancies (
                  canonical_hash, posting_url, job_title, department_or_company,
                  portal_id, portal_name, sector, location, province,
                  required_qualifications_json, duties_json, closing_date,
                  closing_date_raw, salary, reference_number, discovered_from_url, scraped_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(posting_url) DO UPDATE SET
                  job_title=excluded.job_title,
                  department_or_company=excluded.department_or_company,
                  location=excluded.location,
                  province=excluded.province,
                  required_qualifications_json=excluded.required_qualifications_json,
                  duties_json=excluded.duties_json,
                  closing_date=excluded.closing_date,
                  salary=excluded.salary,
                  scraped_at=excluded.scraped_at
                """,
                (
                    r.canonical_hash(),
                    r.posting_url,
                    r.job_title,
                    r.department_or_company,
                    r.portal_id,
                    r.portal_name,
                    r.sector,
                    r.location,
                    r.province,
                    json.dumps(r.required_qualifications, ensure_ascii=False),
                    json.dumps(r.duties, ensure_ascii=False),
                    r.closing_date,
                    r.closing_date_raw,
                    r.salary,
                    r.reference_number,
                    r.discovered_from_url,
                    r.scraped_at,
                ),
            )
        conn.commit()
    finally:
        conn.close()

    return {
        "json": str(json_path),
        "csv": str(csv_path),
        "sqlite": str(db_path),
    }


# ---------------------------------------------------------------------------
# Offline Self-Test (Verifies 2-phase traversal, dedup, extraction & rate limit)
# ---------------------------------------------------------------------------


def run_self_test() -> int:
    pages: Dict[str, str] = {
        "/robots.txt": "User-agent: *\nAllow: /\nCrawl-delay: 0.1\n",
        "/dpsa/vacancy-circular/": """
            <html><head><title>DPSA Vacancy Circulars</title></head><body>
              <h1>Public Service Vacancy Circular</h1>
              <a href="/dpsa/department/health">Department of Health</a>
              <a href="/dpsa/department/education">Department of Basic Education</a>
              <a href="/dpsa/vacancy/101?utm_source=hub">Administrative Officer (Post 101)</a>
            </body></html>
        """,
        "/dpsa/department/health": """
            <html><body>
              <h2>Health Vacancies</h2>
              <a href="/dpsa/vacancy/101">Administrative Officer (Duplicate Check)</a>
              <a href="/dpsa/vacancy/102">Professional Nurse Grade 1</a>
              <a href="/dpsa/department/health?page=2" rel="next">Next</a>
            </body></html>
        """,
        "/dpsa/department/health?page=2": """
            <html><body>
              <h2>Health Vacancies Page 2</h2>
              <a href="/dpsa/vacancy/103">Data Capturer</a>
            </body></html>
        """,
        "/dpsa/department/education": """
            <html><body>
              <a href="/dpsa/vacancy/104">Education Specialist</a>
            </body></html>
        """,
        "/dpsa/vacancy/101": """
            <html><head><title>Administrative Officer | DPSA</title></head><body>
              <h1>Administrative Officer</h1>
              <p>Department: Department of Health</p>
              <p>Centre: Polokwane, Limpopo</p>
              <p>Salary: R308 154 per annum</p>
              <p>Reference: DOH/LP/2026/101</p>
              <p>Closing Date: 28 May 2027</p>
              <h3>Minimum Requirements</h3>
              <ul>
                <li>Grade 12 / National Senior Certificate plus National Diploma in Public Administration</li>
                <li>Valid Code EB Driver's Licence</li>
              </ul>
              <h3>Duties</h3>
              <ul>
                <li>Render administrative and registry support to district clinics</li>
                <li>Compile monthly HR and procurement compliance reports</li>
              </ul>
            </body></html>
        """,
        "/dpsa/vacancy/102": """
            <html><body>
              <h1>Professional Nurse Grade 1</h1>
              <p>Department: Eastern Cape Department of Health</p>
              <p>Location: Bhisho, Eastern Cape</p>
              <p>Closing Date: 2027-06-15</p>
              <h3>Qualifications</h3>
              <ul><li>Degree or Diploma in Nursing with SANC registration</li></ul>
              <h3>Key Performance Areas</h3>
              <ul><li>Provide comprehensive clinical nursing care to patients</li></ul>
            </body></html>
        """,
        "/dpsa/vacancy/103": """
            <html><body>
              <h1>Data Capturer</h1>
              <p>Department: Limpopo Provincial Treasury</p>
              <p>Location: Polokwane</p>
              <p>Closing Date: 15/06/2027</p>
              <h3>Requirements</h3>
              <ul><li>Matric / Grade 12 with computer literacy</li></ul>
              <h3>Responsibilities</h3>
              <ul><li>Capture expenditure vouchers and verify batch schedules</li></ul>
            </body></html>
        """,
        "/dpsa/vacancy/104": """
            <html><body>
              <h1>Education Specialist</h1>
              <p>Department: Eastern Cape Department of Education</p>
              <p>Location: Gqeberha</p>
              <p>Closing Date: 30 June 2027</p>
              <h3>Requirements</h3>
              <ul><li>REQV 14 recognised qualification in Education with SACE registration</li></ul>
              <h3>Duties</h3>
              <ul><li>Support circuit schools with mathematics curriculum moderation</li></ul>
            </body></html>
        """,
        "/company/careers": """
            <html><body>
              <h1>Shoprite Holdings Careers</h1>
              <a href="/company/department/retail">Retail Stores</a>
            </body></html>
        """,
        "/company/department/retail": """
            <html><body>
              <a href="/company/jobs/501">Trainee Store Manager</a>
            </body></html>
        """,
        "/company/jobs/501": """
            <html><head>
              <script type="application/ld+json">
              {
                "@context": "https://schema.org",
                "@type": "JobPosting",
                "title": "Trainee Store Manager",
                "hiringOrganization": {"@type": "Organization", "name": "Shoprite Checkers"},
                "jobLocation": {"@type": "Place", "address": {"addressLocality": "Cape Town", "addressRegion": "Western Cape"}},
                "validThrough": "2027-07-10",
                "qualifications": "Grade 12 / Matric with Maths Literacy",
                "responsibilities": "Manage store floor operations; Supervise cashiers and stock rotation"
              }
              </script>
            </head><body><h1>Trainee Store Manager</h1></body></html>
        """,
    }

    class MockHandler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            body = pages.get(self.path)
            if body is None and not self.path.endswith("/"):
                body = pages.get(f"{self.path}/")
            if body is None:
                self.send_response(404)
                self.end_headers()
                return
            encoded = body.encode("utf-8")
            ctype = "text/plain" if self.path == "/robots.txt" else "text/html; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), MockHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        base = f"http://127.0.0.1:{port}"
        limiter = PoliteRateLimiter(
            default_min_delay=0.06,
            max_jitter=0.02,
            respect_robots=True,
            allow_private_for_test=True,
        )
        test_portals = [
            PortalTarget(
                portal_id="dpsa_test",
                name="DPSA & Provincial Hub Test",
                sector="public_sector",
                base_url=base,
                entry_urls=(f"{base}/dpsa/vacancy-circular/",),
                allowed_hosts=("127.0.0.1",),
                min_delay_seconds=0.08,
            ),
            PortalTarget(
                portal_id="company_test",
                name="Corporate Portal Test",
                sector="company",
                base_url=base,
                entry_urls=(f"{base}/company/careers",),
                allowed_hosts=("127.0.0.1",),
                min_delay_seconds=0.08,
            ),
        ]

        started = time.monotonic()
        all_records: List[ScrapedVacancyRecord] = []
        summaries: List[PortalCrawlSummary] = []
        for target in test_portals:
            summary, recs = crawl_portal(target, limiter, max_listing_pages=10, max_postings=20)
            summaries.append(summary)
            all_records.extend(recs)
        elapsed = time.monotonic() - started

        # Verify deduplication of /dpsa/vacancy/101?utm_source=hub vs /dpsa/vacancy/101
        urls = [r.posting_url for r in all_records]
        assert len(all_records) == 5, f"Expected 5 unique records (got {len(all_records)}): {urls}"
        assert len(set(urls)) == 5, f"Duplicate URLs found: {urls}"

        rec_101 = next(r for r in all_records if r.posting_url.endswith("/101"))
        assert rec_101.job_title == "Administrative Officer", rec_101
        assert rec_101.province == "Limpopo", rec_101
        assert rec_101.closing_date == "2027-05-28", rec_101
        assert len(rec_101.required_qualifications) == 2, rec_101
        assert len(rec_101.duties) == 2, rec_101

        rec_102 = next(r for r in all_records if r.posting_url.endswith("/102"))
        assert rec_102.province == "Eastern Cape", rec_102

        rec_501 = next(r for r in all_records if r.posting_url.endswith("/501"))
        assert rec_501.department_or_company == "Shoprite Checkers", rec_501
        assert rec_501.province == "Western Cape", rec_501
        assert rec_501.closing_date == "2027-07-10", rec_501

        assert elapsed >= 0.4, f"Rate limiter delay unexpectedly fast: {elapsed:.2f}s"

        tmp_out = Path("/tmp/spana_py_scraper_selftest")
        paths = save_outputs(all_records, summaries, tmp_out)
        assert Path(paths["json"]).exists() and Path(paths["csv"]).exists() and Path(paths["sqlite"]).exists()

        print(
            json.dumps(
                {
                    "self_test": "PASSED",
                    "unique_postings_extracted": len(all_records),
                    "elapsed_seconds": round(elapsed, 3),
                    "portals": [asdict(s) for s in summaries],
                    "artifacts": paths,
                },
                indent=2,
            )
        )
        return 0
    finally:
        server.shutdown()
        server.server_close()


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Polite multi-portal SA public-sector, institution, and company job scraper."
    )
    parser.add_argument(
        "--sectors",
        default="public_sector,institution,company",
        help="Comma-separated sectors: public_sector,institution,company",
    )
    parser.add_argument(
        "--portals",
        default="",
        help="Optional comma-separated portal IDs (e.g. dpsa,limpopo,eastern_cape,shoprite)",
    )
    parser.add_argument("--max-pages", type=int, default=8, help="Max listing pages per portal")
    parser.add_argument("--max-posts", type=int, default=25, help="Max detail pages per portal")
    parser.add_argument("--delay", type=float, default=1.8, help="Min polite delay per domain (seconds)")
    parser.add_argument("--output-dir", default="./scraped_output", help="Output folder")
    parser.add_argument("--self-test", action="store_true", help="Run offline local HTML test harness")
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
    )

    if args.self_test:
        return run_self_test()

    allowed_sectors = {s.strip() for s in args.sectors.split(",") if s.strip()}
    wanted_portals = {p.strip().lower() for p in args.portals.split(",") if p.strip()}

    targets = [
        p
        for p in DEFAULT_PORTAL_TARGETS
        if p.sector in allowed_sectors
        and (not wanted_portals or p.portal_id.lower() in wanted_portals)
    ]

    limiter = PoliteRateLimiter(default_min_delay=args.delay)
    all_records: List[ScrapedVacancyRecord] = []
    summaries: List[PortalCrawlSummary] = []

    for target in targets:
        summary, records = crawl_portal(
            target,
            limiter,
            max_listing_pages=args.max_pages,
            max_postings=args.max_posts,
        )
        summaries.append(summary)
        all_records.extend(records)

    saved = save_outputs(all_records, summaries, Path(args.output_dir))
    print(
        json.dumps(
            {
                "total_extracted": len(all_records),
                "portals": [asdict(s) for s in summaries],
                "outputs": saved,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
