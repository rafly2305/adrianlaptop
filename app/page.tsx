import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Adrian Laptop Store Cidodol',
  description: 'Informasi layanan, pengaduan pelanggan, dan garansi Adrian Laptop Store cabang Cidodol.',
  robots: { index: true, follow: true },
};

const services = [
  { icon: '▣', title: 'Penjualan Laptop', text: 'Melayani kebutuhan laptop baru maupun second like new dengan informasi dan pelayanan langsung dari toko.' },
  { icon: '⌕', title: 'Konsultasi Laptop', text: 'Bantu memilih dan memahami kebutuhan perangkat sesuai penggunaan Anda.' },
  { icon: '⚙', title: 'Layanan Service', text: 'Bantuan pemeriksaan dan penanganan kendala laptop oleh tim toko.' },
  { icon: '◎', title: 'Customer Service', text: 'Sampaikan pertanyaan atau kendala agar dapat dicatat dan ditindaklanjuti.' },
  { icon: '✓', title: 'Layanan Garansi', text: 'Ajukan klaim dan pantau perkembangan proses garansi melalui portal pelanggan.' },
];

const steps = [
  ['Masuk ke akun', 'Daftar atau login ke portal customer Adrian Laptop Store.'],
  ['Pilih unit dan ajukan', 'Pilih laptop yang sudah terhubung ke akun atau sampaikan keluhan Anda.'],
  ['Verifikasi di toko', 'Bawa unit dan bukti pembelian ke cabang Cidodol untuk pemeriksaan fisik.'],
  ['Pantau proses', 'Lihat pembaruan status pengaduan atau klaim melalui dashboard customer.'],
];

export default function PublicHomePage() {
  return (
    <main className="public-site">
      <header className="public-nav">
        <div className="public-container nav-inner">
          <Link href="/" className="brand-lockup" aria-label="Adrian Laptop Store Beranda">
            <span className="brand-mark">A</span>
            <span><strong>ADRIAN</strong><small>LAPTOP STORE · CIDODOL</small></span>
          </Link>
          <nav className="desktop-nav" aria-label="Navigasi utama">
            <a href="#beranda">Beranda</a><a href="#tentang">Tentang Kami</a><a href="#layanan">Layanan</a><a href="#garansi">Garansi</a><a href="#kontak">Hubungi Kami</a>
          </nav>
          <details className="mobile-menu"><summary aria-label="Buka menu">☰</summary><nav aria-label="Navigasi mobile"><a href="#beranda">Beranda</a><a href="#tentang">Tentang Kami</a><a href="#layanan">Layanan</a><a href="#garansi">Garansi</a><a href="#kontak">Hubungi Kami</a></nav></details>
          <div className="nav-actions"><Link className="nav-login" href="/customer/login">Login</Link><Link className="nav-register" href="/register">Daftar</Link></div>
        </div>
      </header>

      <section className="hero-section" id="beranda">
        <div className="hero-photo" />
        <div className="hero-shade" />
        <div className="public-container hero-content">
          <span className="eyebrow"><i /> CABANG CIDODOL · JAKARTA SELATAN</span>
          <h1>Solusi Terpercaya untuk <em>Kebutuhan Laptop</em> Anda</h1>
          <p>Penjualan, konsultasi, layanan service, dan dukungan purna jual dengan pelayanan dari Adrian Laptop Store Cidodol.</p>
          <div className="hero-buttons"><Link href="/customer/complaint" className="button button-primary">Ajukan Pengaduan <span>↗</span></Link><a href="#garansi" className="button button-outline">Informasi Garansi</a></div>
          <div className="hero-note"><span>✓</span> Layanan pelanggan dan garansi dalam satu portal</div>
        </div>
        <div className="hero-bottom"><span>ADRIAN LAPTOP STORE</span><span>LAYANAN PELANGGAN CIDODOL</span></div>
      </section>

      <section className="trust-strip"><div className="public-container trust-grid"><div><b>01</b><span>Informasi layanan toko</span></div><div><b>02</b><span>Pengaduan tercatat</span></div><div><b>03</b><span>Pemantauan status</span></div><div><b>04</b><span>Informasi garansi</span></div></div></section>

      <section className="section-pad" id="tentang"><div className="public-container about-grid">
        <div className="about-visual"><div className="about-photo" /><div className="photo-caption"><span className="caption-dot" /> ADrian laptop store <small>BRANCH · CIDODOL</small></div></div>
        <div className="about-copy"><span className="section-kicker">TENTANG KAMI</span><h2>Lebih dari sekadar tempat membeli laptop.</h2><p>Adrian Laptop Store Cidodol hadir untuk membantu kebutuhan perangkat komputasi pelanggan, mulai dari konsultasi laptop hingga layanan setelah pembelian.</p><p>Melalui portal ini, pelanggan dapat menyampaikan pengaduan, mengajukan klaim garansi, dan memantau perkembangan penanganan secara lebih terstruktur.</p><Link href="/register" className="text-link">Buat akun customer <span>→</span></Link></div>
      </div></section>

      <section className="section-pad services-section" id="layanan"><div className="public-container"><div className="section-heading"><div><span className="section-kicker">APA YANG KAMI LAYANI</span><h2>Layanan untuk kebutuhan Anda</h2></div><p>Informasi layanan dan dukungan pelanggan dari satu cabang, Adrian Laptop Store Cidodol.</p></div><div className="service-grid">{services.map((s, i) => <article className="service-card" key={s.title}><span className="service-number">0{i + 1}</span><div className="service-icon">{s.icon}</div><h3>{s.title}</h3><p>{s.text}</p></article>)}</div></div></section>

      <section className="warranty-section" id="garansi"><div className="public-container warranty-grid"><div><span className="section-kicker light-kicker">LAYANAN PURNA JUAL</span><h2>Butuh bantuan terkait garansi laptop?</h2><p>Masuk ke portal customer untuk menghubungkan data pembelian, melihat masa garansi, dan mengajukan klaim. Pengajuan online tetap memerlukan verifikasi unit dan bukti pembelian di toko.</p><div className="warranty-actions"><Link href="/customer/warranty" className="button button-light">Periksa Garansi Saya <span>↗</span></Link><Link href="/customer/complaint" className="button button-ghost-light">Ajukan Pengaduan</Link></div></div><div className="warranty-steps">{steps.map(([title, desc], i) => <div className="warranty-step" key={title}><span>{String(i + 1).padStart(2, '0')}</span><div><b>{title}</b><p>{desc}</p></div></div>)}</div></div></section>

      <section className="section-pad"><div className="public-container faq-wrap"><div><span className="section-kicker">PANDUAN CUSTOMER</span><h2>Bagaimana cara mendapatkan bantuan?</h2><p className="faq-intro">Kami menyediakan beberapa jalur agar pertanyaan, pengaduan, dan klaim Anda dapat ditangani dengan jelas.</p></div><div className="faq-list"><details open><summary>Apakah saya harus memiliki akun untuk mengajukan pengaduan?</summary><p>Ya. Silakan daftar atau login terlebih dahulu agar pengaduan dapat terhubung dengan akun dan dipantau melalui dashboard customer.</p></details><details><summary>Apakah klaim garansi langsung disetujui setelah diajukan?</summary><p>Tidak. Pengajuan online merupakan permintaan pemeriksaan awal. Unit laptop dan bukti pembelian tetap harus dibawa ke toko untuk verifikasi fisik dan administrasi.</p></details><details><summary>Bagaimana jika pembelian saya belum muncul di Garansi Saya?</summary><p>Gunakan menu Garansi Saya untuk mengajukan penghubungan pembelian dengan nomor invoice. Customer Service akan memeriksa kecocokan data transaksi.</p></details><details><summary>Apakah website ini melayani cabang lain?</summary><p>Portal ini dikhususkan untuk layanan pelanggan Adrian Laptop Store cabang Cidodol.</p></details></div></div></section>

      <section className="contact-section" id="kontak"><div className="public-container contact-grid"><div><span className="section-kicker light-kicker">KUNJUNGI KAMI</span><h2>Adrian Laptop Store Cidodol</h2><p>Silakan hubungi atau kunjungi toko untuk konsultasi, pemeriksaan unit, dan kebutuhan layanan pelanggan.</p></div><div className="contact-details"><div><small>ALAMAT</small><p>Jl. Masjid Cidodol, RT. 3/RW. 12, Grogol Selatan, Kec. Kebayoran Lama, Kota Jakarta Selatan, DKI Jakarta</p></div><div><small>WHATSAPP</small><p><a href="https://wa.me/628528654961" target="_blank" rel="noreferrer">0852-8653-4961 ↗</a></p></div><a className="map-link" href="https://www.google.com/maps/search/?api=1&query=Adrian+Laptop+Store+Cidodol" target="_blank" rel="noreferrer">Lihat lokasi di Google Maps ↗</a></div></div></section>

      <footer className="public-footer"><div className="public-container footer-inner"><div className="brand-lockup footer-brand"><span className="brand-mark">A</span><span><strong>ADRIAN</strong><small>LAPTOP STORE · CIDODOL</small></span></div><p>© {new Date().getFullYear()} Adrian Laptop Store Cidodol. Portal layanan pelanggan.</p><div><Link href="/customer/login">Login</Link><Link href="/register">Daftar</Link></div></div></footer>
    </main>
  );
}
