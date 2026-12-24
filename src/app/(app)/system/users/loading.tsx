import pageStyles from '../page.module.css';
import styles from './Users.module.css';

// The shape of the finished page, so nothing jumps when the figures arrive (design kit §9).
export default function Loading() {
  return (
    <div className={pageStyles.pageRoot} aria-busy="true">
      <p className={pageStyles.eyebrow}>System</p>
      <h1 className={pageStyles.h1}>Users</h1>
      <p className={pageStyles.introNote}>Loading the user figures…</p>
      <div className={styles.metrics}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${styles.skeleton}`} style={{ height: 112, borderRadius: 'var(--radius-xl)' }} />
        ))}
      </div>
      <div className={styles.stack}>
        <div className={styles.skeleton} style={{ height: 220, borderRadius: 'var(--radius-xl)' }} />
        <div className={styles.skeleton} style={{ height: 320, borderRadius: 'var(--radius-xl)' }} />
      </div>
    </div>
  );
}
