# ProcureBill — Vendor Procurement & Client Billing Management System

A zero-dependency, Excel-backed desktop web application for managing **Vendor Procurement**, **Material Delivery Tracking**, **Non-Commercial Delivery Challans**, **Delivered-Only Client Invoicing**, **Profitability & KPI Dashboards**, **PDF Exports**, and **Client/Vendor 360° History**.

## Quick Start

1. Double-click **`Start_App.bat`** (or run `powershell -ExecutionPolicy Bypass -File server.ps1 -OpenBrowser`).
2. The local server starts on `http://127.0.0.1:8765/` and opens the web application in your browser.
3. All live data is stored directly in **`data\Procurement_Billing_DB.xlsx`** using structured Excel Tables (`tblClients`, `tblVendors`, `tblProcurement`, `tblChallans`, `tblChallanItems`, `tblInvoices`, `tblInvoiceItems`, `tblSettings`) plus a live formula-driven **`Dashboard`** worksheet.

## Key Business Rules & Features

- **Automatic Item-Wise & Overall P/L**: Enter `Vendor Rate` and `Client Rate` on procurement orders; `PurchaseTotal`, `SalesTotal`, `ProfitLoss`, and `MarginPct` calculate automatically in both the UI and Excel formulas. Loss-making items are highlighted.
- **7 Delivery Statuses**: `Pending PO`, `Ordered`, `Will Deliver Today`, `Partially Delivered`, `Delivered`, `On Hold`, and `Cancelled`.
- **Rate-Free Delivery Challans**: Select **State**, **Bill-To**, and **Ship-To** details to generate Delivery Challans strictly **without** commercial rates or prices.
- **Strict Delivered-Only Invoicing**: Both the backend API and UI enforce that invoices can **only** be created for procurement items whose `DeliveryStatus` is `Delivered` (and not already invoiced). Automatically calculates `CGST+SGST` (intra-state) vs `IGST` (inter-state).
- **KPI Dashboards & Reporting**: Interactive KPIs for Purchase, Sales, Profit, Margin, Deliveries, and Invoice Status, global search, multi-criteria filters, Client & Vendor 360° History drawers, CSV export, `.xlsx` download, and server-generated A4 PDF exports (`Challan PDF`, `Invoice PDF`, `Profitability Report PDF`).
