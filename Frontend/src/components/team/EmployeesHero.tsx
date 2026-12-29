import { Plus, Upload } from "lucide-react";
import { EmployeesIllustration } from "./EmployeesIllustration";

const BULLETS = ["Keep employee records organised", "Record time against customers and projects", "See what labour costs on each project"];

export function EmployeesHero({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  return (
    <section className="ee-team-hero" aria-label="Employees empty state">
      <div className="ee-team-hero-copy">
        <h2>Build your team in one place</h2>
        <p className="ee-team-hero-sub">Add the people who work for you, then record their time and what it costs.</p>
        <ul className="ee-team-bullets">
          {BULLETS.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <div className="ee-team-hero-actions">
          <button type="button" className="btn btn-primary" onClick={onAdd}>
            <Plus size={16} aria-hidden="true" />
            Add employee
          </button>
          <button type="button" className="btn ee-btn-outline-blue" onClick={onImport}>
            <Upload size={16} aria-hidden="true" />
            Import employees
          </button>
        </div>
      </div>
      <div className="ee-team-hero-art">
        <EmployeesIllustration />
      </div>
    </section>
  );
}
