#!/usr/bin/env python3
from __future__ import annotations

import json
import zipfile
from datetime import datetime, timezone
from html import escape
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "docs" / "grac-application"
SCREENSHOT_DIR = OUT_DIR / "screenshots"
DOCX_PATH = OUT_DIR / "게임물내용설명서_타이밍.docx"
TODAY = "2026-06-29"

STAGES = json.loads((ROOT / "src/client/public/data/stages.json").read_text("utf-8"))
TITLES = json.loads((ROOT / "src/client/public/data/titles.json").read_text("utf-8"))

SCREENSHOTS = [
    ("01-home.png", "홈 화면: 스테이지와 데일리 랭킹전 진입"),
    ("02-stage-select.png", "스테이지 선택 화면: 월드/스테이지/별 진행도"),
    ("03-stage-ready.png", "스테이지 준비 화면: 목표 시간과 안내문"),
    ("04-playing.png", "플레이 화면: 목표 시간에 맞춰 정지 버튼 조작"),
    ("05-result.png", "결과 화면: 오차, 기록, 판정 등급 표시"),
    ("06-daily-ranking-ready.png", "데일리 랭킹전 준비 화면: 일일 목표와 기믹 표시"),
    ("07-leaderboard.png", "랭킹 화면: 일일/주간/월간/통산 전광판"),
    ("08-title-collection.png", "칭호 도감 화면: 해금/장착 가능한 칭호"),
]


def q(text: object) -> str:
    return escape(str(text), quote=True)


def ms_to_sec(ms: int) -> str:
    return f"{ms / 1000:.3f}초"


def run(text: str, bold: bool = False, size: int | None = None, color: str | None = None) -> str:
    props = []
    if bold:
        props.append("<w:b/>")
    if size is not None:
        props.append(f'<w:sz w:val="{size * 2}"/>')
        props.append(f'<w:szCs w:val="{size * 2}"/>')
    if color is not None:
        props.append(f'<w:color w:val="{color}"/>')
    props.append('<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/>')
    prop_xml = f"<w:rPr>{''.join(props)}</w:rPr>"
    return f"<w:r>{prop_xml}<w:t xml:space=\"preserve\">{q(text)}</w:t></w:r>"


def para(
    text: str = "",
    style: str | None = None,
    bold: bool = False,
    size: int | None = None,
    color: str | None = None,
    num_id: int | None = None,
    level: int = 0,
    spacing_after: int | None = None,
    keep_next: bool = False,
) -> str:
    p_props = []
    if style:
        p_props.append(f'<w:pStyle w:val="{style}"/>')
    if keep_next:
        p_props.append("<w:keepNext/>")
    if num_id is not None:
        p_props.append(f'<w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="{num_id}"/></w:numPr>')
    if spacing_after is not None:
        p_props.append(f'<w:spacing w:after="{spacing_after}"/>')
    ppr = f"<w:pPr>{''.join(p_props)}</w:pPr>" if p_props else ""
    return f"<w:p>{ppr}{run(text, bold=bold, size=size, color=color)}</w:p>"


def heading(text: str, level: int) -> str:
    style = {1: "Heading1", 2: "Heading2", 3: "Heading3"}[level]
    return para(text, style=style, keep_next=True)


def bullet(items: list[str]) -> str:
    return "".join(para(item, num_id=1, spacing_after=80) for item in items)


def numbered(items: list[str]) -> str:
    return "".join(para(item, num_id=2, spacing_after=80) for item in items)


def table(headers: list[str], rows: list[list[object]], widths: list[int] | None = None, font_size: int = 9) -> str:
    if widths is None:
        width = int(9360 / max(1, len(headers)))
        widths = [width] * len(headers)
        widths[-1] += 9360 - sum(widths)
    grid = "".join(f'<w:gridCol w:w="{width}"/>' for width in widths)
    tbl = [
        '<w:tbl>',
        '<w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblInd w:w="120" w:type="dxa"/>'
        '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>'
        '<w:left w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>'
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>'
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>'
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>'
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/></w:tblBorders>'
        '<w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/>'
        '<w:bottom w:w="80" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>',
        f"<w:tblGrid>{grid}</w:tblGrid>",
    ]

    def row(cells: list[object], header: bool = False) -> str:
        tcs = []
        for idx, cell in enumerate(cells):
            fill = '<w:shd w:fill="F3F4F6"/>' if header else ""
            tcs.append(
                f'<w:tc><w:tcPr><w:tcW w:w="{widths[idx]}" w:type="dxa"/>{fill}</w:tcPr>'
                f'{para(str(cell), bold=header, size=font_size, spacing_after=0)}</w:tc>'
            )
        return f"<w:tr>{''.join(tcs)}</w:tr>"

    tbl.append(row(headers, header=True))
    for item in rows:
        tbl.append(row(item))
    tbl.append("</w:tbl>")
    tbl.append(para("", spacing_after=120))
    return "".join(tbl)


def page_break() -> str:
    return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'


def image_block(rel_id: str, caption: str, image_path: Path, doc_pr_id: int) -> str:
    with Image.open(image_path) as image:
        width_px, height_px = image.size
    cx = int(2.45 * 914400)
    cy = int(cx * height_px / width_px)
    return f"""
<w:p>
  <w:pPr><w:jc w:val="center"/></w:pPr>
  <w:r>
    <w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
        <wp:extent cx="{cx}" cy="{cy}"/>
        <wp:docPr id="{doc_pr_id}" name="{q(caption)}"/>
        <wp:cNvGraphicFramePr/>
        <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:nvPicPr><pic:cNvPr id="{doc_pr_id}" name="{q(image_path.name)}"/><pic:cNvPicPr/></pic:nvPicPr>
              <pic:blipFill><a:blip r:embed="{rel_id}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
              <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing>
  </w:r>
</w:p>
{para(caption, size=9, color="4B5563", spacing_after=180)}
"""


def stage_rows() -> list[list[str]]:
    rows: list[list[str]] = []
    for world in STAGES["worlds"]:
        for stage in world["stages"]:
            rows.append([
                world["worldName"],
                stage["stageId"],
                stage["stageName"],
                ms_to_sec(stage["targetDurationMs"]),
                ms_to_sec(stage["blindStartMs"]),
                stage["gimmickType"],
                f'±{stage["toleranceStar1Ms"]}ms / ±{stage["toleranceStar2Ms"]}ms / ±{stage["toleranceStar3Ms"]}ms',
            ])
    return rows


def title_rows() -> list[list[str]]:
    rows = []
    for title in TITLES:
        if title.get("enabled") is False:
            continue
        rows.append([
            title["titleName"],
            title["category"],
            title["rarity"],
            title["conditionLabel"],
            "1회 영구 해금, 현금성 가치 없음",
        ])
    return rows


def build_document_xml() -> tuple[str, list[tuple[str, Path]]]:
    body: list[str] = []
    body.append(para("게임물내용설명서 - 타이밍", style="Title"))
    body.append(para(f"작성일: {TODAY} · 게임명: 타이밍 · appName: leemae-timing", size=10, color="4B5563"))
    body.append(para("이 문서는 등급분류 신청용 게임물내용설명서 초안입니다. 신청자/사업자 정보, 제출 파일명, 희망 등급, 수수료 정보는 실제 신청 화면에서 최종 확인 후 기입해야 합니다.", bold=True))

    body.append(heading("1. 신청 게임 기본 정보", 1))
    body.append(table(["항목", "내용"], [
        ["게임명", "타이밍"],
        ["앱인토스 appName", "leemae-timing"],
        ["플랫폼", "앱인토스(Apps in Toss) 미니앱 / 모바일 WebView 기반"],
        ["장르", "캐주얼 타이밍 게임"],
        ["희망 이용등급", "전체이용가 권장. 최종 신청 등급은 신청자가 신청 화면에서 확정"],
        ["네트워크 사용", "서버 검증, 랭킹, 칭호/티켓/진행도 저장을 위해 WebSocket 서버 사용"],
        ["과금 정책", "현재 유료 결제, 확률형 아이템, 유료 재화, 광고 보상형 현금성 보상 없음"],
        ["제출자/제작자", "기입 필요"],
        ["담당자 연락처", "기입 필요"],
    ], [2000, 7360], 9))

    body.append(heading("2. 게임 개요 및 주요 줄거리", 1))
    body.append(para("타이밍은 화면에 제시되는 목표 시간에 최대한 정확히 맞춰 정지 버튼을 누르는 초정밀 캐주얼 타이밍 게임입니다. 이용자는 시각적으로 표시되는 타이머, 일정 시점 이후 숫자가 가려지는 블라인드, 화면 흔들림 등 단계별 기믹을 경험하며 자신의 내부 시간 감각을 시험합니다."))
    body.append(para("게임은 별도의 서사형 스토리나 전투를 중심으로 하지 않으며, “목표 시간을 감각으로 맞춘다”는 단일 규칙을 기반으로 스테이지 모드와 데일리 랭킹전 모드를 제공합니다."))

    body.append(heading("3. 주요 모드", 1))
    body.append(heading("3.1 스테이지 모드", 2))
    body.append(bullet([
        "3개 월드, 총 30개 스테이지로 구성됩니다.",
        "1~3단계는 기믹 없이 목표 시간을 보며 맞추는 튜토리얼 성격입니다.",
        "이후 블라인드, 완전 암전, 화면/리듬 교란 등 난이도 요소가 단계적으로 등장합니다.",
        "각 스테이지는 오차 범위에 따라 별 1~3개를 획득합니다.",
        "누적 별 10개, 20개, 30개를 최초로 달성할 때마다 데일리 랭킹전 티켓 1장을 보상으로 지급합니다.",
        "보스 스테이지 직후에는 완화된 보너스 스테이지가 배치되어 피로도를 낮춥니다.",
    ]))
    body.append(heading("3.2 데일리 랭킹전", 2))
    body.append(bullet([
        "매일 목표 시간이 3초~10초 범위에서 서버 기준으로 설정됩니다.",
        "목표 시간 약 3초 전부터 일일 기믹이 적용될 수 있습니다.",
        "이용자는 오늘의 목표 시간에 가장 가까운 기록을 제출하고 일일 랭킹에 참여합니다.",
        "일일 랭킹전의 티켓은 플레이 횟수 제한 수단이며, 금전적 가치, 환전성, 양도성, 배당 기능이 없습니다.",
    ]))

    body.append(heading("4. 게임 조작 방법", 1))
    body.append(numbered([
        "홈 화면에서 스테이지 또는 데일리 랭킹전을 선택합니다.",
        "목표 시간을 확인하고 “게임 시작하기”를 누릅니다.",
        "타이머가 진행되면 목표 시간이라고 판단되는 순간 “정지” 버튼을 누릅니다.",
        "서버가 라운드 시작 시각과 정지 수신 시각을 비교하여 오차를 계산합니다.",
        "결과 화면에서 기록, 목표 대비 오차, 판정 등급, 별 또는 랭킹 반영 여부를 확인합니다.",
    ]))
    body.append(para("키보드 Hotkey는 제공하지 않습니다. 모바일 WebView 환경의 터치 조작 및 PC 브라우저 테스트 환경의 마우스 클릭만 사용합니다."))

    body.append(heading("5. 점수 및 보상 체계", 1))
    body.append(bullet([
        "기본 점수는 목표 시간과 실제 정지 시간의 절대 오차(ms)이며, 오차가 작을수록 좋은 기록입니다.",
        "스테이지 모드는 각 스테이지별 별 1~3개 판정 기준을 사용합니다.",
        "데일리 랭킹전은 오차가 작은 순서로 순위를 산정합니다.",
        "주간/월간/통산 전광판은 일일 랭킹 성과를 기반으로 점수를 누적할 수 있습니다.",
        "누적 별 10개, 20개, 30개 마일스톤 보상으로 데일리 랭킹전 티켓을 획득할 수 있으며, 같은 마일스톤에서는 반복 지급되지 않습니다.",
        "칭호는 업적형 수집 보상이며 현금성 가치가 없습니다.",
    ]))

    body.append(heading("6. 주요 캐릭터 및 아이템", 1))
    body.append(heading("주요 캐릭터", 2))
    body.append(para("스톱워치 마스코트는 홈, 준비, 플레이, 결과 화면에 표시되는 게임 안내용 시각 요소입니다. 대사나 전투 기능은 없습니다."))
    body.append(heading("아이템 및 재화", 2))
    body.append(bullet([
        "유료 아이템 없음",
        "아이템 조합 시스템 없음",
        "확률형 아이템 없음",
        "경품, 쿠폰, 상품권, 암호화폐, NFT 등 경제적 보상 없음",
        "데일리 티켓은 일일 랭킹전 플레이 횟수 제한 수단입니다. 기본 지급 및 누적 별 마일스톤 보상으로만 지급되며 현금화, 양도, 판매, 배당, 환전 불가",
        "칭호는 업적 표시용 장식 보상이며 게임 외부 경제적 가치 없음",
    ]))

    body.append(heading("7. 사행성 및 유해 요소 자체 설명", 1))
    body.append(table(["항목", "내용"], [
        ["사행성", "베팅, 배당, 환전, 현금성 보상, 경품 배출, NFT/암호화폐 보상 없음"],
        ["선정성", "성적 표현, 노출, 성적 행위 묘사 없음"],
        ["폭력성", "전투, 타격, 유혈, 살상, 무기 표현 없음"],
        ["공포", "공포 연출이나 혐오 표현 없음. 일부 스테이지의 ‘암전’은 화면 숫자 가림 기믹임"],
        ["약물", "약물 사용, 음주, 흡연 표현 없음"],
        ["범죄", "범죄 행위 묘사 또는 조장 없음"],
        ["언어", "욕설, 비속어, 차별 표현 없음"],
        ["개인정보", "앱인토스 게임 사용자 식별키와 게임 기록 중심으로 처리. 직접적인 이름/전화번호/생년월일 수집 없음"],
    ], [1600, 7760], 9))

    body.append(heading("8. 서버 검증 및 부정 이용 방지", 1))
    body.append(bullet([
        "게임 시작 시 서버가 라운드 시작 시각을 보관합니다.",
        "정지 요청 수신 시 서버가 수신 시각과 라운드 상태를 기준으로 결과를 계산합니다.",
        "클라이언트가 임의의 결과값을 제출하더라도 서버 기록과 대조하여 검증합니다.",
        "WebSocket 메시지 속도 제한, 중복 라운드 방지, 사용자별 활성 라운드 잠금이 적용됩니다.",
        "랭킹 기록은 서버 검증 결과를 기준으로 저장됩니다.",
    ]))

    body.append(heading("9. 스테이지 목록", 1))
    body.append(table(
        ["월드", "ID", "스테이지명", "목표 시간", "블라인드", "기믹", "별 판정"],
        stage_rows(),
        [1350, 650, 1900, 1050, 1050, 1250, 2110],
        8,
    ))

    body.append(heading("10. 칭호 목록", 1))
    body.append(table(
        ["칭호", "분류", "희귀도", "해금 조건", "비고"],
        title_rows(),
        [1700, 1250, 1100, 3050, 2260],
        8,
    ))

    body.append(heading("11. 주요 화면 설명", 1))
    rels: list[tuple[str, Path]] = []
    for idx, (filename, caption) in enumerate(SCREENSHOTS, start=1):
        image_path = SCREENSHOT_DIR / filename
        if not image_path.exists():
            continue
        rel_id = f"rId{idx}"
        rels.append((rel_id, image_path))
        if idx > 1:
            body.append(page_break())
        body.append(image_block(rel_id, caption, image_path, 100 + idx))

    body.append(page_break())
    body.append(heading("12. 대사집 및 주요 화면 문구", 1))
    body.append(para("본 게임은 캐릭터 간 대화형 대사집이 없습니다. 주요 UI 문구는 다음과 같습니다."))
    body.append(bullet([
        "오직 감각만으로",
        "목표 시간에 딱 맞춰 멈춰보세요.",
        "스테이지",
        "데일리 랭킹전",
        "게임 시작하기",
        "정지",
        "오차 계산 중",
        "스테이지 결과",
        "판정 등급",
        "실시간 전광판",
        "칭호 도감",
    ]))
    body.append(heading("13. 게임 종료", 1))
    body.append(para("앱인토스 미니앱 또는 브라우저 WebView를 닫으면 게임 이용이 종료됩니다. 아케이드 게임물의 경품 배출, 별도 정산, 실물 보상 배출 기능은 없습니다."))
    body.append(heading("14. 제출 전 기입 필요 항목", 1))
    body.append(bullet([
        "제작자/배급자 명칭",
        "사업자등록번호",
        "게임물제작업자등록증 또는 게임물배급업자등록증 보유 여부",
        "담당자 이름, 전화번호, 이메일",
        "최종 희망 이용등급",
        "신청 화면에서 선택할 플랫폼/장르/이용형태",
        "실제 제출 실행 파일명 및 버전",
        "심의 수수료 입금증",
    ]))

    sect = (
        '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>'
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>'
        "</w:sectPr>"
    )
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f"<w:body>{''.join(body)}{sect}</w:body></w:document>"
    )
    return document, rels


def styles_xml() -> str:
    return """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/><w:b/><w:sz w:val="46"/><w:szCs w:val="46"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="320" w:after="160"/><w:keepNext/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/><w:color w:val="2E74B5"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="120"/><w:keepNext/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/><w:color w:val="2E74B5"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="160" w:after="80"/><w:keepNext/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Malgun Gothic"/><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/><w:color w:val="1F4D78"/></w:rPr></w:style>
</w:styles>
"""


def numbering_xml() -> str:
    return """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>
"""


def rels_xml(image_rels: list[tuple[str, Path]]) -> str:
    rels = [
        '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
        '<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>',
    ]
    for idx, (rel_id, image_path) in enumerate(image_rels, start=1):
        rels.append(f'<Relationship Id="{rel_id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image{idx}.png"/>')
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(rels) + "</Relationships>"


def content_types_xml() -> str:
    return """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>
"""


def package_rels_xml() -> str:
    return """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>
"""


def core_xml() -> str:
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>게임물내용설명서 - 타이밍</dc:title>
  <dc:creator>타이밍 운영팀</dc:creator>
  <cp:lastModifiedBy>타이밍 운영팀</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">{now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">{now}</dcterms:modified>
</cp:coreProperties>
"""


def app_xml() -> str:
    return """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Application>Codex OOXML Builder</Application>
  <DocSecurity>0</DocSecurity>
  <ScaleCrop>false</ScaleCrop>
  <Company>기입 필요</Company>
</Properties>
"""


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    document_xml, image_rels = build_document_xml()
    with zipfile.ZipFile(DOCX_PATH, "w", compression=zipfile.ZIP_DEFLATED) as package:
        package.writestr("[Content_Types].xml", content_types_xml())
        package.writestr("_rels/.rels", package_rels_xml())
        package.writestr("word/document.xml", document_xml)
        package.writestr("word/styles.xml", styles_xml())
        package.writestr("word/numbering.xml", numbering_xml())
        package.writestr("word/_rels/document.xml.rels", rels_xml(image_rels))
        package.writestr("docProps/core.xml", core_xml())
        package.writestr("docProps/app.xml", app_xml())
        for idx, (_, image_path) in enumerate(image_rels, start=1):
            package.write(image_path, f"word/media/image{idx}.png")
    print(DOCX_PATH)


if __name__ == "__main__":
    main()
