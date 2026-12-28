import styles from './loading.module.css';

// Matches the /ipos page layout so navigation renders immediately while the IPO list and cached briefs load (#698).
export default function IposPageLoading() {
  return (
    <div className={styles.pageRoot} role="status" aria-label="Loading IPO tracker">
      <div className={`${styles.skeleton} ${styles.eyebrow}`} />
      <div className={`${styles.skeleton} ${styles.title}`} />
      <div className={styles.tabs}>
        <div className={`${styles.skeleton} ${styles.tab}`} />
        <div className={`${styles.skeleton} ${styles.tab}`} />
        <div className={`${styles.skeleton} ${styles.tab}`} />
      </div>
      <div className={styles.list}>
        <div className={`${styles.skeleton} ${styles.card}`} />
        <div className={`${styles.skeleton} ${styles.card}`} />
        <div className={`${styles.skeleton} ${styles.card}`} />
      </div>
    </div>
  );
}
