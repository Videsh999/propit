import styles from "./workspace.module.css";

export default function LoadingCommandCenter() {
  return (
    <main className={styles.gate} aria-busy="true" data-staff-workspace>
      <section className={styles.gateCard}>
        <h1>Command Center</h1>
        <p role="status">Checking staff access…</p>
      </section>
    </main>
  );
}
