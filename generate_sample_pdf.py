#!/usr/bin/env python3
"""
Generate a VMware/Broadcom-style exam dump PDF using only Python stdlib.
Writes a minimal valid PDF with text-based question blocks.
"""

import struct
import zlib

# ── Exam content ────────────────────────────────────────────────────────────────
QUESTIONS = [
    {
        "num": 1,
        "text": "Which VMware vSphere component is responsible for managing virtual machine resources and scheduling?",
        "choices": [
            ("A", "vCenter Server"),
            ("B", "ESXi Hypervisor"),
            ("C", "vSAN"),
            ("D", "NSX Manager"),
        ],
        "answer": "B",
        "explanation": "The ESXi Hypervisor is the core virtualization layer that manages physical hardware resources and schedules CPU, memory, and I/O for virtual machines running on the host.",
    },
    {
        "num": 2,
        "text": "An administrator needs to ensure high availability for critical VMs. Which two vSphere features should be configured? (Choose two)",
        "choices": [
            ("A", "vSphere HA"),
            ("B", "vSphere DRS"),
            ("C", "vSphere FT"),
            ("D", "vSphere Storage vMotion"),
            ("E", "vSphere vDS"),
        ],
        "answer": "A C",
        "explanation": "vSphere HA (High Availability) automatically restarts VMs on other hosts after a failure, while vSphere FT (Fault Tolerance) provides zero-downtime protection by maintaining a live shadow VM.",
    },
    {
        "num": 3,
        "text": "A company is migrating workloads to VMware Cloud on AWS. Which statement accurately describes the NSX-T logical network used in this environment?",
        "choices": [
            ("A", "NSX-T requires physical network changes at the AWS infrastructure level"),
            ("B", "NSX-T creates overlay networks that are independent of the underlying physical network"),
            ("C", "NSX-T can only be deployed with vSphere Standard Switches"),
            ("D", "NSX-T requires a dedicated physical NIC for each logical segment"),
        ],
        "answer": "B",
        "explanation": "NSX-T uses GENEVE-encapsulated overlay networks (Tunnel Endpoints) that run on top of the physical underlay without requiring changes to the physical network infrastructure.",
    },
    {
        "num": 4,
        "text": "Which three statements are true about VMware vSAN stretched clusters? (Choose three)",
        "choices": [
            ("A", "A witness host is required at a third site"),
            ("B", "vSAN stretched clusters require a minimum of 4 fault domains"),
            ("C", "The witness host stores data components"),
            ("D", "Data is synchronously replicated between the two data sites"),
            ("E", "vSAN stretched clusters provide site-level high availability"),
            ("F", "A minimum 25 Gbps inter-site link is always required"),
        ],
        "answer": "A D E",
        "explanation": "vSAN stretched clusters require: a witness at a third site (A) to provide quorum, synchronous replication between primary sites (D) ensuring RPO=0, and site-level HA (E) meaning VMs restart automatically on the surviving site. The witness does NOT store data components — it only stores metadata (witness components).",
    },
    {
        "num": 5,
        "text": "An administrator wants to configure VMware Aria Operations to monitor a vSphere environment. Place the following steps in the correct order to add a vCenter adapter.",
        "choices": [
            ("A", "Enter vCenter Server credentials and connection details"),
            ("B", "Navigate to Data Sources and select Integrations"),
            ("C", "Validate the connection and save the adapter instance"),
            ("D", "Log in to Aria Operations console as admin"),
            ("E", "Click Add Account and select VMware vCenter"),
        ],
        "answer": "D B E A C",
        "explanation": "The correct sequence to add a vCenter adapter in Aria Operations is: log in (D), navigate to Data Sources > Integrations (B), click Add Account and select vCenter (E), enter credentials (A), then validate and save (C).",
    },
    {
        "num": 6,
        "text": "Which vSphere feature allows live migration of a running virtual machine between hosts WITHOUT shared storage?",
        "choices": [
            ("A", "vSphere vMotion"),
            ("B", "vSphere Storage vMotion"),
            ("C", "vSphere Enhanced vMotion (EVC)"),
            ("D", "vSphere Cross vCenter vMotion"),
        ],
        "answer": "A",
        "explanation": "vSphere vMotion supports live migration of running VMs across hosts, and since vSphere 6.0 it can also migrate VMs without shared storage (combining vMotion and Storage vMotion in a single operation). Enhanced vMotion Compatibility (EVC) is a CPU compatibility feature, not a migration type.",
    },
    {
        "num": 7,
        "text": "A VMware Cloud Foundation (VCF) deployment uses which two components to deliver the management domain? (Choose two)",
        "choices": [
            ("A", "SDDC Manager"),
            ("B", "VMware Aria Suite Lifecycle"),
            ("C", "vCenter Server"),
            ("D", "NSX-V"),
            ("E", "VMware Site Recovery Manager"),
        ],
        "answer": "A C",
        "explanation": "The VCF management domain is built on SDDC Manager, which automates lifecycle operations, and vCenter Server, which manages the ESXi hosts in the management domain. NSX-T (not NSX-V) is used in VCF 4.x+ for networking.",
    },
    {
        "num": 8,
        "text": "Which VMware solution provides drag and drop workload migration between on-premises vSphere and VMware Cloud on AWS with no application downtime?",
        "choices": [
            ("A", "VMware HCX"),
            ("B", "VMware Site Recovery Manager"),
            ("C", "VMware vSphere Replication"),
            ("D", "VMware Aria Migration"),
        ],
        "answer": "A",
        "explanation": "VMware HCX (Hybrid Cloud Extension) provides bulk and live migration capabilities including HCX vMotion (zero-downtime), Bulk Migration, Cold Migration, and Replication-Assisted vMotion (RAV) for migrating workloads between on-premises and VMware Cloud environments.",
    },
    {
        "num": 9,
        "text": "An administrator is configuring vSphere Distributed Switch (vDS) port groups. Which three options can be configured per port group? (Choose three)",
        "choices": [
            ("A", "VLAN tagging policy"),
            ("B", "Load balancing algorithm"),
            ("C", "MTU size of the physical adapter"),
            ("D", "Traffic shaping policy"),
            ("E", "Security policy overrides"),
            ("F", "Physical adapter speed"),
        ],
        "answer": "A B D",
        "explanation": "At the vDS port group level, administrators can configure: VLAN policy (A) for network segmentation, load balancing algorithm (B) for NIC teaming, and traffic shaping (D) for bandwidth control. MTU is configured at the vDS level, not per port group. Security overrides and physical adapter speed are not per-portgroup settings.",
    },
    {
        "num": 10,
        "text": "Match each VMware NSX component with its primary function. Drag and drop the components to the correct descriptions.",
        "choices": [
            ("A", "NSX Manager — Centralized management and control plane for NSX-T"),
            ("B", "NSX Edge — Provides North-South routing and gateway services"),
            ("C", "TEP (Tunnel Endpoint) — Encapsulates and decapsulates overlay network traffic"),
            ("D", "NSX Controller — Manages the distributed data plane (deprecated in NSX-T 3.0+)"),
        ],
        "answer": "A B C D",
        "explanation": "NSX Manager is the central control plane UI/API; NSX Edge nodes handle North-South traffic, NAT, VPN, and load balancing; TEPs handle GENEVE encapsulation for overlay tunnels; NSX Controller functionality was merged into NSX Manager Cluster in NSX-T 3.0.",
    },
]

# ── Minimal PDF writer ──────────────────────────────────────────────────────────

def escape_pdf_str(s):
    """Escape special chars for PDF string literals."""
    s = s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)').replace('\r', '\\r')
    return s

def wrap_text(text, max_chars=85):
    """Simple word-wrap returning list of lines."""
    words = text.split()
    lines = []
    current = []
    length = 0
    for word in words:
        if length + len(word) + (1 if current else 0) > max_chars:
            if current:
                lines.append(' '.join(current))
            current = [word]
            length = len(word)
        else:
            if current:
                length += 1
            current.append(word)
            length += len(word)
    if current:
        lines.append(' '.join(current))
    return lines

def build_page_content(questions_on_page):
    """Build PDF content stream text for a list of question dicts."""
    lines_out = []
    lines_out.append("BT")
    lines_out.append("/F1 11 Tf")
    lines_out.append("50 780 Td")
    lines_out.append("14 TL")  # leading

    def add_line(text, bold=False, indent=0):
        font = "/F2" if bold else "/F1"
        lines_out.append(f"{font} 11 Tf")
        if indent:
            lines_out.append(f"{indent} 0 Td")
        lines_out.append(f"({escape_pdf_str(text)}) Tj")
        lines_out.append("T*")
        if indent:
            lines_out.append(f"{-indent} 0 Td")

    for q in questions_on_page:
        # Question header
        header = f"QUESTION {q['num']}"
        add_line(header, bold=True)

        # Question text (wrapped)
        for wl in wrap_text(q['text']):
            add_line(wl)

        add_line("")  # blank line

        # Choices
        for letter, text in q['choices']:
            choice_line = f"{letter}. {text}"
            for i, wl in enumerate(wrap_text(choice_line, max_chars=80)):
                if i == 0:
                    add_line(wl, indent=0)
                else:
                    add_line("   " + wl, indent=0)

        add_line("")

        # Answer
        add_line(f"Answer: {q['answer']}", bold=True)
        add_line("")

        # Explanation
        add_line("Explanation:", bold=True)
        for wl in wrap_text(q['explanation']):
            add_line(wl)

        add_line("")
        add_line("---")
        add_line("")

    lines_out.append("ET")
    return "\n".join(lines_out)


def write_pdf(filepath, questions):
    """Write a multi-page PDF with the questions."""
    objects = []   # list of (offset, content_bytes)
    offsets = []

    # We'll split questions across pages (4 per page approx)
    pages_content = []
    chunk_size = 3
    for i in range(0, len(questions), chunk_size):
        pages_content.append(questions[i:i+chunk_size])

    num_pages = len(pages_content)

    # Object numbering:
    # 1: catalog
    # 2: pages
    # 3: font F1 (Helvetica)
    # 4: font F2 (Helvetica-Bold)
    # 5..5+num_pages-1: page objects
    # 5+num_pages..5+2*num_pages-1: content streams

    font_obj_id = 3
    font_bold_obj_id = 4
    first_page_obj_id = 5
    first_content_obj_id = 5 + num_pages

    total_objects = 4 + num_pages * 2  # catalog, pages, 2 fonts, N pages, N contents

    pdf_parts = []
    obj_offsets = {}  # obj_id -> byte offset

    header = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
    pdf_parts.append(header)
    current_offset = len(header)

    def write_obj(obj_id, content_bytes):
        nonlocal current_offset
        obj_offsets[obj_id] = current_offset
        chunk = f"{obj_id} 0 obj\n".encode() + content_bytes + b"\nendobj\n"
        pdf_parts.append(chunk)
        current_offset += len(chunk)

    # Build content streams first to get lengths
    content_streams = {}
    for i, page_qs in enumerate(pages_content):
        cs = build_page_content(page_qs).encode('latin-1', errors='replace')
        content_streams[i] = cs

    # Object 1: Catalog
    write_obj(1, b"<< /Type /Catalog /Pages 2 0 R >>")

    # Object 2: Pages
    page_refs = " ".join(f"{first_page_obj_id + i} 0 R" for i in range(num_pages))
    write_obj(2, f"<< /Type /Pages /Kids [{page_refs}] /Count {num_pages} >>".encode())

    # Object 3: Font Helvetica
    write_obj(3, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")

    # Object 4: Font Helvetica-Bold
    write_obj(4, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")

    # Page objects + content streams
    for i in range(num_pages):
        page_obj_id = first_page_obj_id + i
        content_obj_id = first_content_obj_id + i

        # Page object
        page_dict = (
            f"<< /Type /Page /Parent 2 0 R "
            f"/MediaBox [0 0 612 842] "
            f"/Contents {content_obj_id} 0 R "
            f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>"
        ).encode()
        write_obj(page_obj_id, page_dict)

        # Content stream
        cs = content_streams[i]
        stream_dict = f"<< /Length {len(cs)} >>\nstream\n".encode() + cs + b"\nendstream"
        write_obj(content_obj_id, stream_dict)

    # Cross-reference table
    xref_offset = current_offset
    xref_lines = ["xref\n", f"0 {max(obj_offsets.keys()) + 1}\n", "0000000000 65535 f \n"]
    for obj_id in range(1, max(obj_offsets.keys()) + 1):
        off = obj_offsets.get(obj_id, 0)
        xref_lines.append(f"{off:010d} 00000 n \n")

    xref_bytes = "".join(xref_lines).encode()
    pdf_parts.append(xref_bytes)

    # Trailer
    trailer = (
        f"trailer\n<< /Size {max(obj_offsets.keys()) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n"
    ).encode()
    pdf_parts.append(trailer)

    with open(filepath, 'wb') as f:
        for part in pdf_parts:
            f.write(part)

    print(f"PDF written to {filepath}")
    print(f"  Pages: {num_pages}")
    print(f"  Questions: {len(questions)}")


if __name__ == "__main__":
    import os
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sample_vmware_exam.pdf")
    write_pdf(out, QUESTIONS)
